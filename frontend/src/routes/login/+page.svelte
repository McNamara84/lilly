<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		fetchAuthOptions,
		login,
		resendVerification,
		startOAuth,
		type AuthOptionsResponse,
		type LoginResponse,
		type OAuthProvider
	} from '#lib/api/auth.js';
	import { deactivateAccountLocally, initAuth } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import TwoFactorLogin from '#lib/components/auth/TwoFactorLogin.svelte';
	import PasskeyButton from '#lib/components/auth/PasskeyButton.svelte';
	import ReleaseNotes from '#lib/components/changelog/ReleaseNotes.svelte';
	import OfflineNotice from '#lib/components/offline/OfflineNotice.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { passkeysSupported } from '#lib/passkeys/browser.js';
	import { offerPasskeyAutofill, signInWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { PasskeyCancelled, passkeyErrorMessage } from '#lib/passkeys/errors.js';
	import { focusFirstInvalid } from '#lib/utils/form-errors.js';

	// Keep server-rendered controls inactive until client event handlers are attached.
	let ready = $state(false);
	let passkeySupported = $state(true);
	onMount(() => {
		passkeySupported = passkeysSupported();
		ready = true;
		return () => {
			disposed = true;
			passkeyOffer?.abort();
		};
	});

	let email = $state('');
	let password = $state('');
	let errorMessage = $state('');
	let isLoading = $state(false);
	/** Fields show their errors only after the form was sent. */
	let emailChecked = $state(false);
	let passwordChecked = $state(false);
	let showResendVerification = $state(false);
	let resendSent = $state(false);
	let authOptions = $state<AuthOptionsResponse | null>(null);
	let oauthLoading = $state<OAuthProvider | null>(null);
	let passkeyLoading = $state(false);
	let passkeyNotice = $state('');
	/** The password was accepted and the server waits for a code. */
	let codeRequired = $state(false);
	let form = $state<HTMLFormElement>();
	let emailInput = $state<HTMLInputElement>();
	// Browsers allow only one passkey request at a time, so the autofill offer ends before a dialog.
	let passkeyOffer: AbortController | undefined;
	let disposed = false;
	const offline = getOfflineStatus();

	let trimmedEmail = $derived(email.trim());
	let oauthErrorCode = $derived(page.url.searchParams.get('oauth_error'));
	let oauthError = $derived(oauthErrorMessage(oauthErrorCode));

	$effect(() => {
		void loadAuthOptions();
	});

	async function loadAuthOptions() {
		try {
			authOptions = await fetchAuthOptions();
		} catch {
			authOptions = null;
		}
		if (authOptions?.passkeys && !disposed) void offerPasskeys();
	}

	let successMessage = $derived.by(() => {
		const params = page.url.searchParams;
		if (params.get('registered') === 'true')
			return 'Registrierung erfolgreich! Bitte prüfe deine E-Mails und bestätige deine Adresse.';
		if (params.get('verified') === 'true')
			return 'E-Mail erfolgreich bestätigt! Du kannst dich jetzt anmelden.';
		if (params.get('reset') === 'true')
			return 'Passwort erfolgreich geändert. Du kannst dich jetzt neu anmelden. Falls du Passkeys nutzt, gelten sie weiter. Prüfe sie nach der Anmeldung im Profil unter „Anmeldung und Sicherheit“.';
		if (params.get('recovered') === 'true')
			return 'Dein Konto ist wiederhergestellt. Du kannst dich jetzt neu anmelden.';
		if (params.get('verify_error') === 'invalid') return '';
		return '';
	});

	let verifyError = $derived(
		page.url.searchParams.get('verify_error') === 'invalid'
			? 'Der Bestätigungslink ist ungültig oder abgelaufen.'
			: ''
	);

	let emailError = $derived(
		emailChecked && !trimmedEmail
			? 'E-Mail-Adresse ist erforderlich'
			: emailChecked && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
				? 'Bitte eine gültige E-Mail-Adresse eingeben'
				: ''
	);

	let passwordError = $derived(
		passwordChecked && !password.trim() ? 'Passwort ist erforderlich' : ''
	);
	let isFormValid = $derived(
		trimmedEmail !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) && password.trim() !== ''
	);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		emailChecked = true;
		passwordChecked = true;

		if (!isFormValid) return focusFirstInvalid(form);

		isLoading = true;
		clearMessages();

		try {
			const result = await login({ email: trimmedEmail, password });
			if (result.two_factor_required) {
				passkeyOffer?.abort();
				password = '';
				passwordChecked = false;
				codeRequired = true;
			} else await completeSignIn(result);
		} catch (err) {
			const error = err as Error & { code?: string };
			if (error.code === 'EMAIL_NOT_VERIFIED') showUnverifiedEmail();
			else errorMessage = error.message || 'Ein unerwarteter Fehler ist aufgetreten';
		} finally {
			isLoading = false;
		}
	}

	async function restartSignIn(message: string) {
		codeRequired = false;
		errorMessage = message;
		await tick();
		document.getElementById('password')?.focus();
		if (authOptions?.passkeys) void offerPasskeys();
	}

	function clearMessages() {
		errorMessage = '';
		passkeyNotice = '';
		showResendVerification = false;
	}

	function showUnverifiedEmail() {
		errorMessage = 'Deine E-Mail-Adresse wurde noch nicht bestätigt.';
		showResendVerification = true;
	}

	async function completeSignIn(result: LoginResponse) {
		passkeyOffer?.abort();
		if (result.account_state === 'pending_deletion') {
			await deactivateAccountLocally();
			await goto(resolve('account/deletion'));
			return;
		}
		await initAuth(true);
		const returnTo = page.url.searchParams.get('return_to');
		await goto(resolve(returnTo === '/oauth/link' ? '/oauth/link' : '/'));
	}

	function showPasskeyFailure(cause: unknown) {
		if (cause instanceof PasskeyCancelled)
			passkeyNotice =
				'Die Anmeldung mit Passkey wurde abgebrochen. Du kannst es erneut versuchen oder dich anders anmelden.';
		else if ((cause as { code?: string } | null)?.code === 'EMAIL_NOT_VERIFIED')
			showUnverifiedEmail();
		else errorMessage = passkeyErrorMessage(cause);
	}

	async function handlePasskey() {
		passkeyOffer?.abort();
		passkeyLoading = true;
		clearMessages();
		try {
			await completeSignIn(await signInWithPasskey());
		} catch (cause) {
			showPasskeyFailure(cause);
			void offerPasskeys();
		} finally {
			passkeyLoading = false;
		}
	}

	/** Let the browser suggest stored passkeys in the email field, without any dialog. */
	async function offerPasskeys() {
		passkeyOffer?.abort();
		const offer = (passkeyOffer = new AbortController());
		try {
			const result = await offerPasskeyAutofill(offer.signal);
			if (result && !offer.signal.aborted) await completeSignIn(result);
		} catch (cause) {
			if (offer.signal.aborted) return;
			clearMessages();
			showPasskeyFailure(cause);
		}
	}

	async function handleOAuth(provider: OAuthProvider) {
		if (!authOptions?.oauth[provider]) return;
		oauthLoading = provider;
		clearMessages();
		try {
			const authorizationUrl = await startOAuth(provider, 'login');
			window.location.assign(authorizationUrl);
		} catch (cause) {
			errorMessage =
				cause instanceof Error ? cause.message : 'OAuth konnte nicht gestartet werden.';
			oauthLoading = null;
		}
	}

	function oauthErrorMessage(code: string | null): string {
		switch (code) {
			case 'OAUTH_PROVIDER_DENIED':
				return 'Die Anmeldung beim Anbieter wurde abgebrochen.';
			case 'OAUTH_VERIFIED_EMAIL_REQUIRED':
				return 'Der Anbieter hat keine bestätigte primäre E-Mail-Adresse bereitgestellt.';
			case 'OAUTH_REGISTRATION_REQUIRED':
				return 'Für diese Anbieter-Identität existiert noch kein LILLY-Konto.';
			case 'OAUTH_STATE_INVALID':
				return 'Der Anmeldevorgang ist abgelaufen oder ungültig. Bitte versuche es erneut.';
			case 'OAUTH_PROVIDER_DISABLED':
				return 'Dieser Anmeldeanbieter ist derzeit nicht verfügbar.';
			case 'OAUTH_PROVIDER_ERROR':
				return 'Der Anmeldeanbieter konnte nicht erreicht werden. Bitte versuche es erneut.';
			default:
				return '';
		}
	}

	async function handleResendVerification() {
		if (!trimmedEmail) {
			// A passkey sign-in works without an address, but the mail needs one.
			emailChecked = true;
			emailInput?.focus();
			return;
		}
		try {
			await resendVerification(trimmedEmail);
			resendSent = true;
		} catch {
			resendSent = true;
		}
	}
</script>

<svelte:head>
	<title>Anmelden – LILLY</title>
</svelte:head>

<div
	class="min-h-[calc(100vh-3.5rem)] flex flex-col items-center justify-center gap-4 px-4 py-8 login-background"
>
	<div class="glass-elevated w-full max-w-[420px] p-8">
		<!-- Logo & Tagline -->
		<div class="text-center mb-8">
			<h1 class="text-4xl font-bold mb-2" style="color: var(--color-brand-700);">LILLY</h1>
			<p style="color: var(--text-secondary);" class="text-sm">
				Listing Inventory for Lovely Little Yellowbacks
			</p>
		</div>

		{#if codeRequired}
			<TwoFactorLogin onsignedin={completeSignIn} onrestart={restartSignIn} />
		{:else}
			<!-- Login Form -->
			<div class="mb-4"><OfflineNotice feature="Die Anmeldung" /></div>
			<form
				bind:this={form}
				onsubmit={handleSubmit}
				class="space-y-4"
				novalidate
				data-testid="login-form"
			>
				{#if successMessage}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: rgba(34, 197, 94, 0.1); border: 1px solid rgba(34, 197, 94, 0.3); color: #22c55e;"
						role="status"
						data-testid="login-success"
					>
						{successMessage}
					</div>
				{/if}

				{#if verifyError}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444;"
						role="alert"
						data-testid="verify-error"
					>
						{verifyError}
					</div>
				{/if}

				{#if oauthError}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444;"
						role="alert"
						data-testid="oauth-error"
					>
						{oauthError}
						{#if oauthErrorCode === 'OAUTH_REGISTRATION_REQUIRED'}
							<a class="ml-1 underline" href={resolve('register')}>Jetzt registrieren</a>
						{/if}
					</div>
				{/if}

				{#if errorMessage}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444;"
						role="alert"
						data-testid="login-error"
					>
						{errorMessage}
						{#if showResendVerification}
							<div class="mt-2">
								{#if resendSent}
									<p class="text-xs" style="color: var(--text-secondary);">
										Bestätigungsmail wurde erneut gesendet.
									</p>
								{:else}
									<button
										type="button"
										onclick={handleResendVerification}
										class="underline text-xs font-medium"
										style="color: var(--color-brand-500);"
										data-testid="resend-verification-button"
									>
										Bestätigungsmail erneut senden
									</button>
								{/if}
							</div>
						{/if}
					</div>
				{/if}

				{#if passkeyNotice}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-secondary);"
						role="status"
						data-testid="passkey-notice"
					>
						{passkeyNotice}
					</div>
				{/if}

				<!-- Email -->
				<div>
					<label
						for="email"
						class="block text-sm font-medium mb-1.5"
						style="color: var(--text-secondary);"
					>
						E-Mail
					</label>
					<input
						disabled={!ready}
						id="email"
						data-testid="email-input"
						type="email"
						bind:value={email}
						bind:this={emailInput}
						placeholder="name@example.com"
						autocomplete="username webauthn"
						class="w-full rounded-lg px-4 py-2.5 text-sm outline-none transition-colors"
						style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
						aria-invalid={emailError ? 'true' : undefined}
						aria-describedby={emailError ? 'email-error' : undefined}
					/>
					{#if emailError}
						<p id="email-error" class="mt-1 text-xs" style="color: #ef4444;">{emailError}</p>
					{/if}
				</div>

				<!-- Password -->
				<div>
					<label
						for="password"
						class="block text-sm font-medium mb-1.5"
						style="color: var(--text-secondary);"
					>
						Passwort
					</label>
					<input
						disabled={!ready}
						id="password"
						data-testid="password-input"
						type="password"
						bind:value={password}
						placeholder="••••••••"
						autocomplete="current-password"
						class="w-full rounded-lg px-4 py-2.5 text-sm outline-none transition-colors"
						style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
						aria-invalid={passwordError ? 'true' : undefined}
						aria-describedby={passwordError ? 'password-error' : undefined}
					/>
					{#if passwordError}
						<p id="password-error" class="mt-1 text-xs" style="color: #ef4444;">{passwordError}</p>
					{/if}
				</div>

				<!-- Submit Button -->
				<button
					type="submit"
					data-testid="submit-button"
					disabled={!ready || isLoading}
					class="w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
					style="background-color: var(--color-brand-700);"
				>
					{#if isLoading}
						<span class="inline-flex items-center gap-2">
							<svg
								class="animate-spin h-4 w-4"
								xmlns="http://www.w3.org/2000/svg"
								fill="none"
								viewBox="0 0 24 24"
							>
								<circle
									class="opacity-25"
									cx="12"
									cy="12"
									r="10"
									stroke="currentColor"
									stroke-width="4"
								></circle>
								<path
									class="opacity-75"
									fill="currentColor"
									d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
								></path>
							</svg>
							Anmelden…
						</span>
					{:else}
						Anmelden
					{/if}
				</button>
			</form>

			<!-- Divider -->
			<div class="flex items-center gap-3 my-6">
				<div class="flex-1 h-px" style="background-color: var(--glass-border);"></div>
				<span class="text-xs" style="color: var(--text-tertiary);">oder weiter mit</span>
				<div class="flex-1 h-px" style="background-color: var(--glass-border);"></div>
			</div>

			<!-- Passkey -->
			{#if !authOptions || authOptions.passkeys}
				<div class="mb-3">
					<PasskeyButton
						label="Mit Passkey anmelden"
						busyLabel="Warte auf Passkey …"
						busy={passkeyLoading}
						disabled={!ready ||
							!offline.online ||
							!authOptions ||
							!passkeySupported ||
							isLoading ||
							oauthLoading !== null}
						testid="passkey-login"
						onclick={handlePasskey}
					/>
					<p
						class="mt-1.5 text-xs"
						style="color: var(--text-secondary);"
						data-testid={passkeySupported ? 'passkey-hint' : 'passkey-unsupported'}
					>
						{#if passkeySupported}
							Bestätige dich an deinem Gerät mit Fingerabdruck, Gesicht, PIN oder
							Sicherheitsschlüssel. LILLY erhält keine biometrischen Daten.
						{:else}
							Dieser Browser unterstützt keine Passkeys. Bitte melde dich anders an.
						{/if}
					</p>
				</div>
			{/if}

			<!-- OAuth Buttons -->
			<div class="grid grid-cols-2 gap-3">
				<button
					type="button"
					disabled={!offline.online || !authOptions?.oauth.google || oauthLoading !== null}
					onclick={() => handleOAuth('google')}
					class="flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
					style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-secondary);"
					title={authOptions?.oauth.google
						? 'Mit Google anmelden'
						: 'Google-Login ist nicht konfiguriert'}
					data-testid="oauth-google"
				>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
						<path
							fill="#4285F4"
							d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
						></path>
						<path
							fill="#34A853"
							d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
						></path>
						<path
							fill="#FBBC05"
							d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
						></path>
						<path
							fill="#EA4335"
							d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
						></path>
					</svg>
					{oauthLoading === 'google' ? 'Weiterleitung …' : 'Google'}
				</button>
				<button
					type="button"
					disabled={!offline.online || !authOptions?.oauth.github || oauthLoading !== null}
					onclick={() => handleOAuth('github')}
					class="flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
					style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-secondary);"
					title={authOptions?.oauth.github
						? 'Mit GitHub anmelden'
						: 'GitHub-Login ist nicht konfiguriert'}
					data-testid="oauth-github"
				>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
						<path
							d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"
						></path>
					</svg>
					{oauthLoading === 'github' ? 'Weiterleitung …' : 'GitHub'}
				</button>
			</div>

			<!-- Links -->
			<div class="mt-6 text-center space-y-2">
				<p class="text-sm">
					<a
						href={resolve('forgot-password')}
						style="color: var(--color-brand-500);"
						class="font-medium"
						data-testid="forgot-password-link"
					>
						Passwort vergessen oder Passkey verloren?
					</a>
				</p>

				<p class="text-sm" style="color: var(--text-secondary);">
					Noch kein Konto?

					<a href={resolve('register')} style="color: var(--color-brand-500);" class="font-medium">
						Registrieren
					</a>
				</p>
			</div>
		{/if}
	</div>
	<div class="w-full max-w-[420px]"><ReleaseNotes /></div>
</div>

<style>
	.login-background {
		background:
			radial-gradient(ellipse at 20% 50%, rgba(6, 182, 212, 0.08) 0%, transparent 50%),
			radial-gradient(ellipse at 80% 20%, rgba(14, 165, 233, 0.06) 0%, transparent 50%),
			radial-gradient(ellipse at 50% 80%, rgba(6, 182, 212, 0.04) 0%, transparent 50%),
			var(--surface-base);
	}
</style>
