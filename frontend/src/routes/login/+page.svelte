<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import {
		fetchAuthOptions,
		login,
		resendVerification,
		startOAuth,
		type AuthOptionsResponse,
		type LoginResponse,
		type OAuthProvider
	} from '#lib/api/auth.js';
	import { deactivateAccountLocally, getAuthState, initAuth } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import TwoFactorLogin from '#lib/components/auth/TwoFactorLogin.svelte';
	import SignInMethods from '#lib/components/auth/SignInMethods.svelte';
	import ReleaseNotes from '#lib/components/changelog/ReleaseNotes.svelte';
	import OfflineNotice from '#lib/components/offline/OfflineNotice.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { offerPasskeyAutofill, signInWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { PasskeyCancelled } from '#lib/passkeys/errors.js';
	import { focusFirstInvalid } from '#lib/utils/form-errors.js';
	import {
		rememberOAuthReturn,
		safeReturnPath,
		takeOAuthReturn,
		withReturnPath
	} from '#lib/utils/sign-in-return.js';

	// Keep server-rendered controls inactive until client event handlers are attached.
	let ready = $state(false);
	onMount(() => {
		ready = true;
		return () => {
			disposed = true;
			passkeyOffer?.abort();
		};
	});

	let email = $state('');
	let password = $state('');
	let failure = $state('');
	let isLoading = $state(false);
	/** Fields show their errors only after the form was sent. */
	let emailChecked = $state(false);
	let passwordChecked = $state(false);
	let showResendVerification = $state(false);
	let resendSent = $state(false);
	let authOptions = $state<AuthOptionsResponse | null>(null);
	/** The options are known or could not be loaded, so the card has its final height. */
	let optionsSettled = $state(false);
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
	/** Set by `completeSignIn`, so that the new session does not leave the page a second time. */
	let signingIn = false;
	const offline = getOfflineStatus();
	const auth = getAuthState();

	let trimmedEmail = $derived(email.trim());
	let oauthErrorCode = $derived(page.url.searchParams.get('oauth_error'));
	let oauthError = $derived(oauthErrorMessage(oauthErrorCode));

	/** Google and GitHub lose the address of this page when they report an error. */
	let rememberedTarget = $state<string | null>(null);
	let target = $derived(safeReturnPath(page.url.searchParams.get('return_to')) ?? rememberedTarget);
	let registerAddress = $derived(withReturnPath('register', target));
	onMount(() => {
		if (oauthErrorCode) rememberedTarget = takeOAuthReturn();
	});

	$effect(() => {
		if (auth.isLoading || !auth.isAuthenticated || signingIn) return;
		// The address changes on the way out, which must not start another navigation.
		untrack(() => {
			// The first two ended every session, which this tab has not noticed yet. The last one explains
			// why Google or GitHub did not confirm a member again.
			const stay = ['reset', 'recovered', 'oauth_error'];
			if (!stay.some((key) => page.url.searchParams.has(key))) void leave();
		});
	});

	async function leave() {
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- safeReturnPath allows only paths within LILLY
		await goto(target ?? resolve('/'), { replace: true });
	}

	$effect(() => {
		void loadAuthOptions();
	});

	async function loadAuthOptions() {
		try {
			authOptions = await fetchAuthOptions();
		} catch {
			authOptions = null;
		}
		optionsSettled = true;
		if (authOptions?.passkeys && !disposed) void offerPasskeys();
	}

	let successMessage = $derived.by(() => {
		const params = page.url.searchParams;
		if (params.get('registered') === 'true')
			return 'Registrierung erfolgreich! Bitte prüfe deine E-Mails und bestätige deine Adresse.';
		if (params.get('verified') === 'true')
			return 'E-Mail erfolgreich bestätigt! Du kannst dich jetzt anmelden.';
		if (params.get('reset') === 'true')
			return 'Passwort erfolgreich geändert. Du kannst dich jetzt neu anmelden.';
		if (params.get('recovered') === 'true')
			return 'Dein Konto ist wiederhergestellt. Du kannst dich jetzt neu anmelden.';
		if (params.get('verify_error') === 'invalid') return '';
		return '';
	});

	let passkeyNote = $derived(
		page.url.searchParams.get('reset') === 'true'
			? 'Deine Passkeys gelten weiter. Prüfe sie nach der Anmeldung im Profil unter „Anmeldung und Sicherheit“.'
			: ''
	);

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
			else failure = error.message || 'Ein unerwarteter Fehler ist aufgetreten';
		} finally {
			isLoading = false;
		}
	}

	async function restartSignIn(message: string) {
		codeRequired = false;
		failure = message;
		await tick();
		document.getElementById('password')?.focus();
		if (authOptions?.passkeys) void offerPasskeys();
	}

	function clearMessages() {
		failure = '';
		passkeyNotice = '';
		showResendVerification = false;
	}

	function showUnverifiedEmail() {
		failure = 'Deine E-Mail-Adresse wurde noch nicht bestätigt.';
		showResendVerification = true;
	}

	async function completeSignIn(result: LoginResponse) {
		passkeyOffer?.abort();
		signingIn = true;
		if (result.account_state === 'pending_deletion') {
			await deactivateAccountLocally();
			await goto(resolve('account/deletion'));
			return;
		}
		await initAuth(true);
		await leave();
	}

	function showPasskeyFailure(cause: unknown) {
		if (cause instanceof PasskeyCancelled)
			passkeyNotice =
				'Die Anmeldung mit Passkey wurde abgebrochen. Du kannst es erneut versuchen oder dich anders anmelden.';
		else if ((cause as { code?: string } | null)?.code === 'EMAIL_NOT_VERIFIED')
			showUnverifiedEmail();
		else failure = errorMessage(cause, 'Die Anmeldung hat nicht geklappt.');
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
		oauthLoading = provider;
		clearMessages();
		try {
			const authorizationUrl = await startOAuth(provider, 'login');
			rememberOAuthReturn(target);
			window.location.assign(authorizationUrl);
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'OAuth konnte nicht gestartet werden.';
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
	class="min-h-[calc(100vh-3.5rem)] flex flex-col items-center gap-4 px-4 py-8 sm:py-16 login-background"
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
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
							<a class="ml-1 underline" href={registerAddress}>Jetzt registrieren</a>
						{/if}
					</div>
				{/if}

				{#if failure}
					<div
						class="rounded-lg px-4 py-3 text-sm"
						style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444;"
						role="alert"
						data-testid="login-error"
					>
						{failure}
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

			<!-- Links -->
			<div class="mt-6 text-center space-y-2">
				<p class="text-sm">
					<a
						href={resolve('forgot-password')}
						style="color: var(--color-brand-500);"
						class="font-medium"
						data-testid="forgot-password-link"
					>
						Passwort vergessen?
					</a>
				</p>

				<p class="text-sm" style="color: var(--text-secondary);">
					Noch kein Konto?

					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
					<a href={registerAddress} style="color: var(--color-brand-500);" class="font-medium">
						Registrieren
					</a>
				</p>
			</div>

			<!-- Last, so that nothing above moves when the methods appear. -->
			<SignInMethods
				options={authOptions}
				action="login"
				disabled={!ready || !offline.online || isLoading}
				busy={passkeyLoading ? 'passkey' : oauthLoading}
				onpasskey={handlePasskey}
				onoauth={handleOAuth}
				{passkeyNote}
			/>
		{/if}
	</div>
	{#if optionsSettled}
		<div class="w-full max-w-[420px]"><ReleaseNotes /></div>
	{/if}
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
