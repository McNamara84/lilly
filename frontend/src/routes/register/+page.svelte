<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		fetchAuthOptions,
		register,
		startOAuth,
		type AuthOptionsResponse,
		type OAuthProvider
	} from '#lib/api/auth.js';
	import { checkPasswordStrength, MIN_SCORE } from '#lib/utils/password-strength.js';
	import SignInMethods from '#lib/components/auth/SignInMethods.svelte';
	import PasswordStrengthMeter from '#lib/components/auth/PasswordStrengthMeter.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import OfflineNotice from '#lib/components/offline/OfflineNotice.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { registerWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { PasskeyCancelled } from '#lib/passkeys/errors.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { focusFirstInvalid } from '#lib/utils/form-errors.js';
	import {
		rememberOAuthReturn,
		safeReturnPath,
		takeOAuthReturn,
		withReturnPath
	} from '#lib/utils/sign-in-return.js';

	let displayName = $state('');
	// Keep server-rendered controls inactive until client event handlers are attached.
	let ready = $state(false);
	onMount(() => {
		ready = true;
	});

	let email = $state('');
	let password = $state('');
	let passwordConfirmation = $state('');
	let privacyConsent = $state(false);
	let failure = $state(oauthErrorMessage(page.url.searchParams.get('oauth_error')));
	let isLoading = $state(false);
	let oauthLoading = $state<OAuthProvider | null>(null);
	let passkeyLoading = $state(false);
	let passkeyNotice = $state('');
	const offline = getOfflineStatus();
	const auth = getAuthState();
	let authOptions = $state<AuthOptionsResponse | null>(null);
	let serverFieldErrors = $state<Record<string, string>>({});

	let form = $state<HTMLFormElement>();
	/** Fields show their errors only after the form was sent. */
	let displayNameChecked = $state(false);
	let emailChecked = $state(false);
	let passwordChecked = $state(false);
	let passwordConfirmationChecked = $state(false);
	let consentChecked = $state(false);

	let trimmedDisplayName = $derived(displayName.trim());
	let trimmedEmail = $derived(email.trim());
	let privacyPolicyVersion = $derived(authOptions?.privacy_policy.version ?? '');

	/** Google and GitHub lose the address of this page when they report an error. */
	let rememberedTarget = $state<string | null>(null);
	let target = $derived(safeReturnPath(page.url.searchParams.get('return_to')) ?? rememberedTarget);
	let signInAddress = $derived(withReturnPath('login', target));
	onMount(() => {
		if (page.url.searchParams.has('oauth_error')) rememberedTarget = takeOAuthReturn();
	});

	$effect(() => {
		if (auth.isLoading || !auth.isAuthenticated) return;
		// The address changes on the way out, which must not start another navigation.
		untrack(() => {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- safeReturnPath allows only paths within LILLY
			void goto(target ?? resolve('/'), { replace: true });
		});
	});

	async function openSignIn() {
		const returnTo = target ? `&return_to=${encodeURIComponent(target)}` : '';
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- query params appended to resolved route
		await goto(`${resolve('login')}?registered=true${returnTo}`);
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
	}

	/** The options may have failed to load when the page was opened. */
	async function requirePolicyVersion(): Promise<string> {
		if (!authOptions) await loadAuthOptions();
		if (!authOptions)
			throw new Error(
				'Registrierungsoptionen konnten nicht geladen werden. Bitte versuche es erneut.'
			);
		return authOptions.privacy_policy.version;
	}

	let passwordStrength = $derived(
		checkPasswordStrength(password, [trimmedDisplayName, trimmedEmail])
	);
	let displayNameError = $derived(
		serverFieldErrors.display_name ||
			(displayNameChecked && !trimmedDisplayName ? 'Anzeigename ist erforderlich' : '')
	);

	let emailError = $derived(
		serverFieldErrors.email ||
			(emailChecked && !trimmedEmail
				? 'E-Mail-Adresse ist erforderlich'
				: emailChecked && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
					? 'Bitte eine gültige E-Mail-Adresse eingeben'
					: '')
	);

	let passwordError = $derived(
		serverFieldErrors.password ||
			(passwordChecked && !password
				? 'Passwort ist erforderlich'
				: passwordChecked && password.length < 8
					? 'Passwort muss mindestens 8 Zeichen lang sein'
					: passwordChecked && passwordStrength.score < MIN_SCORE
						? 'Passwort ist zu schwach'
						: '')
	);

	let passwordConfirmationError = $derived(
		serverFieldErrors.password_confirmation ||
			(passwordConfirmationChecked && !passwordConfirmation
				? 'Passwortbestätigung ist erforderlich'
				: passwordConfirmationChecked && passwordConfirmation !== password
					? 'Passwörter stimmen nicht überein'
					: '')
	);

	let privacyConsentError = $derived(
		serverFieldErrors.privacy_consent ||
			(consentChecked && !privacyConsent ? 'Bitte stimme der Datenschutzerklärung zu.' : '')
	);
	let isPersonValid = $derived(
		trimmedDisplayName !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
	);
	let isFormValid = $derived(
		isPersonValid &&
			password.length >= 8 &&
			passwordStrength.score >= MIN_SCORE &&
			passwordConfirmation === password &&
			privacyConsent
	);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		displayNameChecked = true;
		emailChecked = true;
		passwordChecked = true;
		passwordConfirmationChecked = true;
		consentChecked = true;

		if (!isFormValid) return focusFirstInvalid(form);

		isLoading = true;
		failure = '';
		passkeyNotice = '';
		serverFieldErrors = {};

		try {
			await register({
				display_name: trimmedDisplayName,
				email: trimmedEmail,
				password,
				password_confirmation: passwordConfirmation,
				privacy_consent: privacyConsent,
				privacy_policy_version: await requirePolicyVersion()
			});
			await openSignIn();
		} catch (err) {
			const apiError = err as Error & { code?: string; fields?: Record<string, string> };
			if (apiError.code === 'PRIVACY_POLICY_CHANGED') {
				privacyConsent = false;
				await loadAuthOptions();
			}
			serverFieldErrors = apiError.fields ?? {};
			failure = apiError.fields
				? 'Bitte überprüfe die markierten Felder.'
				: err instanceof Error
					? err.message
					: 'Ein unerwarteter Fehler ist aufgetreten';
			await focusFirstInvalid(form);
		} finally {
			isLoading = false;
		}
	}

	/** Check only the fields that the chosen method needs, besides the consent. */
	function checkOnly(needsPerson: boolean) {
		displayNameChecked = needsPerson;
		emailChecked = needsPerson;
		passwordChecked = false;
		passwordConfirmationChecked = false;
		consentChecked = true;
		failure = '';
		passkeyNotice = '';
		serverFieldErrors = {};
	}

	async function handlePasskey() {
		checkOnly(true);
		if (!isPersonValid || !privacyConsent) {
			failure = 'Bitte überprüfe die markierten Felder.';
			return focusFirstInvalid(form);
		}
		passkeyLoading = true;
		try {
			await registerWithPasskey({
				display_name: trimmedDisplayName,
				email: trimmedEmail,
				privacy_consent: true,
				privacy_policy_version: privacyPolicyVersion
			});
			await openSignIn();
		} catch (cause) {
			if (cause instanceof PasskeyCancelled) {
				passkeyNotice =
					'Die Registrierung mit Passkey wurde abgebrochen. Es wurde kein Konto angelegt.';
				return;
			}
			const error = cause as Error & { code?: string; fields?: Record<string, string> };
			if (error.code === 'PRIVACY_POLICY_CHANGED') {
				privacyConsent = false;
				await loadAuthOptions();
			}
			serverFieldErrors = error.fields ?? {};
			failure = errorMessage(cause, 'Die Registrierung hat nicht geklappt.');
			await focusFirstInvalid(form);
		} finally {
			passkeyLoading = false;
		}
	}

	async function handleOAuth(provider: OAuthProvider) {
		checkOnly(false);
		if (!privacyConsent) return focusFirstInvalid(form);
		oauthLoading = provider;
		try {
			const authorizationUrl = await startOAuth(provider, 'register', {
				privacy_consent: true,
				privacy_policy_version: privacyPolicyVersion
			});
			rememberOAuthReturn(target);
			window.location.assign(authorizationUrl);
		} catch (cause) {
			if ((cause as Error & { code?: string }).code === 'PRIVACY_POLICY_CHANGED') {
				privacyConsent = false;
				await loadAuthOptions();
			}
			failure = cause instanceof Error ? cause.message : 'OAuth konnte nicht gestartet werden.';
			oauthLoading = null;
			await focusFirstInvalid(form);
		}
	}

	function oauthErrorMessage(code: string | null): string {
		switch (code) {
			case 'PRIVACY_POLICY_CHANGED':
				return 'Die Datenschutzerklärung wurde geändert. Bitte lies sie erneut und stimme der aktuellen Version zu.';
			case 'PRIVACY_CONSENT_REQUIRED':
				return 'Für die Registrierung ist deine ausdrückliche Datenschutz-Einwilligung erforderlich.';
			case 'OAUTH_PROVIDER_DENIED':
				return 'Die Registrierung beim Anbieter wurde abgebrochen.';
			case 'OAUTH_VERIFIED_EMAIL_REQUIRED':
				return 'Der Anbieter hat keine bestätigte primäre E-Mail-Adresse bereitgestellt.';
			case 'OAUTH_STATE_INVALID':
				return 'Der Registrierungsvorgang ist abgelaufen oder ungültig. Bitte versuche es erneut.';
			case 'OAUTH_PROVIDER_DISABLED':
				return 'Dieser Registrierungsanbieter ist derzeit nicht verfügbar.';
			case 'OAUTH_PROVIDER_ERROR':
				return 'Der Registrierungsanbieter konnte nicht erreicht werden. Bitte versuche es erneut.';
			default:
				return '';
		}
	}
</script>

<svelte:head>
	<title>Registrieren – LILLY</title>
</svelte:head>

<div
	class="min-h-[calc(100vh-3.5rem)] flex items-start justify-center px-4 py-8 sm:py-16 register-background"
>
	<div class="glass-elevated w-full max-w-[420px] p-8">
		<!-- Logo & Tagline -->
		<div class="text-center mb-8">
			<h1 class="text-4xl font-bold mb-2" style="color: var(--color-brand-700);">LILLY</h1>
			<p style="color: var(--text-secondary);" class="text-sm">
				Listing Inventory for Lovely Little Yellowbacks
			</p>
		</div>

		<!-- Register Form -->
		<div class="mb-4"><OfflineNotice feature="Die Registrierung" /></div>
		<form
			bind:this={form}
			onsubmit={handleSubmit}
			class="space-y-4"
			novalidate
			data-testid="register-form"
		>
			{#if failure}
				<div
					class="rounded-lg px-4 py-3 text-sm"
					style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #ef4444;"
					role="alert"
					data-testid="register-error"
				>
					{failure}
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

			<!-- Display Name -->
			<div>
				<label
					for="display-name"
					class="block text-sm font-medium mb-1.5"
					style="color: var(--text-secondary);"
				>
					Anzeigename
				</label>
				<input
					disabled={!ready}
					id="display-name"
					data-testid="display-name-input"
					type="text"
					bind:value={displayName}
					oninput={() => (serverFieldErrors = { ...serverFieldErrors, display_name: '' })}
					placeholder="Max Mustermann"
					autocomplete="name"
					class="w-full rounded-lg px-4 py-2.5 text-sm outline-none transition-colors"
					style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
					aria-invalid={displayNameError ? 'true' : undefined}
					aria-describedby={displayNameError ? 'display-name-error' : undefined}
				/>
				{#if displayNameError}
					<p id="display-name-error" class="mt-1 text-xs" style="color: #ef4444;">
						{displayNameError}
					</p>
				{/if}
			</div>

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
					oninput={() => (serverFieldErrors = { ...serverFieldErrors, email: '' })}
					placeholder="name@example.com"
					autocomplete="email"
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
					oninput={() => (serverFieldErrors = { ...serverFieldErrors, password: '' })}
					placeholder="••••••••"
					autocomplete="new-password"
					class="w-full rounded-lg px-4 py-2.5 text-sm outline-none transition-colors"
					style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
					aria-invalid={passwordError ? 'true' : undefined}
					aria-describedby="password-strength-info{passwordError ? ' password-error' : ''}"
				/>
				{#if password}
					<PasswordStrengthMeter strength={passwordStrength} />
				{/if}
				{#if passwordError}
					<p id="password-error" class="mt-1 text-xs" style="color: #ef4444;">
						{passwordError}
					</p>
				{/if}
			</div>

			<!-- Password Confirmation -->
			<div>
				<label
					for="password-confirmation"
					class="block text-sm font-medium mb-1.5"
					style="color: var(--text-secondary);"
				>
					Passwort bestätigen
				</label>
				<input
					disabled={!ready}
					id="password-confirmation"
					data-testid="password-confirmation-input"
					type="password"
					bind:value={passwordConfirmation}
					oninput={() => (serverFieldErrors = { ...serverFieldErrors, password_confirmation: '' })}
					placeholder="••••••••"
					autocomplete="new-password"
					class="w-full rounded-lg px-4 py-2.5 text-sm outline-none transition-colors"
					style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
					aria-invalid={passwordConfirmationError ? 'true' : undefined}
					aria-describedby={passwordConfirmationError ? 'password-confirmation-error' : undefined}
				/>
				{#if passwordConfirmationError}
					<p id="password-confirmation-error" class="mt-1 text-xs" style="color: #ef4444;">
						{passwordConfirmationError}
					</p>
				{/if}
			</div>

			<!-- Privacy Consent -->
			<div class="flex items-start gap-3">
				<input
					disabled={!ready}
					id="privacy-consent"
					data-testid="privacy-consent-checkbox"
					type="checkbox"
					bind:checked={privacyConsent}
					onchange={() => (serverFieldErrors = { ...serverFieldErrors, privacy_consent: '' })}
					aria-invalid={privacyConsentError ? 'true' : undefined}
					aria-describedby="privacy-policy-version{privacyConsentError
						? ' privacy-consent-error'
						: ''}"
					class="mt-0.5 h-4 w-4 rounded accent-[var(--color-brand-700)]"
				/>
				<div class="text-sm" style="color: var(--text-secondary);">
					<label for="privacy-consent">
						Ich stimme der
						<a
							href={resolve('privacy')}
							class="underline font-medium"
							style="color: var(--color-brand-500);"
							target="_blank"
							rel="noopener noreferrer"
						>
							Datenschutzerklärung
						</a>
						zu.
					</label>
					<!-- The reserved line keeps the button in place while the version is loading. -->
					<p id="privacy-policy-version" class="min-h-4 text-xs">
						{privacyPolicyVersion ? `Version ${privacyPolicyVersion}` : ''}
					</p>
				</div>
			</div>
			{#if privacyConsentError}
				<p id="privacy-consent-error" class="-mt-2 text-xs" style="color: #ef4444;">
					{privacyConsentError}
				</p>
			{/if}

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
							aria-hidden="true"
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
						Registrieren…
					</span>
				{:else}
					Registrieren
				{/if}
			</button>
		</form>

		<!-- Links -->
		<div class="mt-6 text-center">
			<p class="text-sm" style="color: var(--text-secondary);">
				Bereits ein Konto?

				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
				<a href={signInAddress} style="color: var(--color-brand-500);" class="font-medium">
					Anmelden
				</a>
			</p>
		</div>

		<!-- Last, so that nothing above moves when the methods appear. -->
		<SignInMethods
			options={authOptions}
			action="register"
			disabled={!ready || !offline.online || isLoading}
			busy={passkeyLoading ? 'passkey' : oauthLoading}
			onpasskey={handlePasskey}
			onoauth={handleOAuth}
		/>
	</div>
</div>

<style>
	.register-background {
		background:
			radial-gradient(ellipse at 20% 50%, rgba(6, 182, 212, 0.08) 0%, transparent 50%),
			radial-gradient(ellipse at 80% 20%, rgba(14, 165, 233, 0.06) 0%, transparent 50%),
			radial-gradient(ellipse at 50% 80%, rgba(6, 182, 212, 0.04) 0%, transparent 50%),
			var(--surface-base);
	}
</style>
