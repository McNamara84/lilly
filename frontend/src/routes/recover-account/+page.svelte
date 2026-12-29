<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { fetchAuthOptions } from '#lib/api/auth.js';
	import { recoverWithPassword } from '#lib/api/passkeys.js';
	import PasskeyButton from '#lib/components/auth/PasskeyButton.svelte';
	import PasswordStrengthMeter from '#lib/components/auth/PasswordStrengthMeter.svelte';
	import OfflineNotice from '#lib/components/offline/OfflineNotice.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { passkeysSupported } from '#lib/passkeys/browser.js';
	import { recoverWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { PasskeyCancelled } from '#lib/passkeys/errors.js';
	import { checkPasswordStrength, MIN_SCORE } from '#lib/utils/password-strength.js';

	const offline = getOfflineStatus();
	// Keep server-rendered controls inactive until client event handlers are attached.
	let ready = $state(false);
	let passkeySupported = $state(true);
	/** Unknown until the server answers. */
	let passkeysEnabled = $state<boolean | null>(null);
	let removeExisting = $state(true);
	let password = $state('');
	let passwordConfirmation = $state('');
	let touched = $state(false);
	let action = $state<'passkey' | 'password' | null>(null);
	let failure = $state('');
	let notice = $state('');
	let serverFieldErrors = $state<Record<string, string>>({});

	let token = $derived(page.url.searchParams.get('token') ?? '');
	let tokenAvailable = $derived(token.length >= 43 && token.length <= 128);
	let strength = $derived(checkPasswordStrength(password));
	let passwordError = $derived(
		serverFieldErrors.password ||
			(!touched
				? ''
				: password.length < 8
					? 'Passwort muss mindestens 8 Zeichen lang sein'
					: password.length > 128
						? 'Passwort darf höchstens 128 Zeichen lang sein'
						: strength.score < MIN_SCORE
							? 'Passwort ist zu schwach'
							: '')
	);
	let confirmationError = $derived(
		serverFieldErrors.password_confirmation ||
			(touched && passwordConfirmation !== password ? 'Passwörter stimmen nicht überein' : '')
	);
	let disabled = $derived(!ready || !offline.online || action !== null);

	onMount(() => {
		passkeySupported = passkeysSupported();
		ready = true;
		void fetchAuthOptions()
			.then((options) => (passkeysEnabled = options.passkeys))
			// The server decides anyway; a password remains possible.
			.catch(() => (passkeysEnabled = true));
	});

	async function recover(kind: 'passkey' | 'password', request: () => Promise<unknown>) {
		action = kind;
		failure = '';
		notice = '';
		serverFieldErrors = {};
		try {
			await request();
			// Drop the token from the history before leaving the page.
			await goto(resolve('recover-account'), { shallow: true, replace: true });
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- query appended to resolved path
			await goto(`${resolve('login')}?recovered=true`);
		} catch (cause) {
			if (cause instanceof PasskeyCancelled) {
				notice = 'Der Vorgang wurde abgebrochen. An deinem Konto hat sich nichts geändert.';
			} else {
				serverFieldErrors = (cause as { fields?: Record<string, string> } | null)?.fields ?? {};
				failure = errorMessage(cause, 'Der Zugang konnte nicht wiederhergestellt werden.');
			}
		} finally {
			action = null;
		}
	}

	const createPasskey = () => recover('passkey', () => recoverWithPasskey(token, removeExisting));

	function setPassword(event: SubmitEvent) {
		event.preventDefault();
		serverFieldErrors = {};
		touched = true;
		if (passwordError || confirmationError) return;
		void recover('password', () =>
			recoverWithPassword({
				token,
				password,
				password_confirmation: passwordConfirmation,
				remove_existing: removeExisting
			})
		);
	}
</script>

<svelte:head>
	<title>Konto wiederherstellen – LILLY</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<div
	class="min-h-[calc(100vh-3.5rem)] flex items-start justify-center px-4 py-8 sm:py-16 auth-background"
>
	<section class="glass-elevated w-full max-w-[440px] p-8" aria-labelledby="recover-title">
		<h1 id="recover-title" class="text-3xl font-bold mb-3" style="color: var(--color-brand-700);">
			Konto wiederherstellen
		</h1>
		{#if !tokenAvailable}
			<div
				role="alert"
				class="rounded-lg px-4 py-3 text-sm mb-5"
				style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #dc2626;"
				data-testid="missing-recovery-token"
			>
				Dieser Link ist unvollständig oder ungültig. Fordere bitte einen neuen an.
			</div>
			<a
				href={resolve('forgot-password')}
				class="font-medium text-sm"
				style="color: var(--color-brand-500);"
			>
				Neuen Link anfordern
			</a>
		{:else}
			<div class="mb-4"><OfflineNotice feature="Die Wiederherstellung" /></div>
			{#if passkeysEnabled === null}
				<p class="text-sm" style="color: var(--text-secondary);">Wird geladen …</p>
			{:else}
				<p class="text-sm mb-4" style="color: var(--text-secondary);">
					{passkeysEnabled
						? 'Lege einen neuen Passkey an oder wähle ein Passwort.'
						: 'Wähle ein neues Passwort.'}
					Danach meldest du dich auf allen Geräten neu an.
				</p>
				<div aria-live="polite">
					{#if failure}
						<div
							role="alert"
							class="rounded-lg px-4 py-3 text-sm mb-4"
							style="background-color: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); color: #dc2626;"
							data-testid="recover-error"
						>
							{failure}
						</div>
					{:else if notice}
						<p
							class="rounded-lg px-4 py-3 text-sm mb-4"
							style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-secondary);"
							data-testid="recover-notice"
						>
							{notice}
						</p>
					{/if}
				</div>

				<div class="mb-6 flex items-start gap-3">
					<input
						id="remove-existing"
						type="checkbox"
						bind:checked={removeExisting}
						disabled={!ready || action !== null}
						aria-describedby="remove-existing-hint"
						class="mt-0.5 h-4 w-4 rounded accent-[var(--color-brand-700)]"
						data-testid="remove-existing"
					/>
					<div class="text-sm">
						<label for="remove-existing" class="font-medium">
							Alle bisherigen Passkeys entfernen
						</label>
						<p id="remove-existing-hint" style="color: var(--text-secondary);">
							Empfohlen, wenn ein Gerät verloren oder gestohlen wurde.
						</p>
					</div>
				</div>

				{#if passkeysEnabled}
					<PasskeyButton
						label="Neuen Passkey anlegen"
						busyLabel="Warte auf Passkey …"
						busy={action === 'passkey'}
						disabled={disabled || !passkeySupported}
						primary
						testid="recover-passkey"
						onclick={createPasskey}
					/>
					{#if !passkeySupported}
						<p
							class="mt-1.5 text-xs"
							style="color: var(--text-secondary);"
							data-testid="passkey-unsupported"
						>
							Dieser Browser unterstützt keine Passkeys. Lege ein Passwort fest oder öffne den Link
							in einem anderen Browser.
						</p>
					{/if}
					<div class="flex items-center gap-3 my-6">
						<div class="flex-1 h-px" style="background-color: var(--glass-border);"></div>
						<span class="text-xs" style="color: var(--text-tertiary);">
							oder Passwort festlegen
						</span>
						<div class="flex-1 h-px" style="background-color: var(--glass-border);"></div>
					</div>
				{/if}

				<form
					onsubmit={setPassword}
					novalidate
					class="space-y-5"
					data-testid="recover-password-form"
				>
					<div>
						<label for="recover-password-input" class="block text-sm font-medium mb-1.5">
							Neues Passwort
						</label>
						<input
							id="recover-password-input"
							data-testid="recover-password-input"
							disabled={!ready}
							type="password"
							bind:value={password}
							oninput={() => (serverFieldErrors = { ...serverFieldErrors, password: '' })}
							autocomplete="new-password"
							class="w-full rounded-lg px-4 py-2.5 text-sm outline-none"
							style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
							aria-invalid={passwordError ? 'true' : undefined}
							aria-describedby={passwordError ? 'recover-password-error' : undefined}
						/>
						{#if password}
							<PasswordStrengthMeter {strength} id="recover-password-strength" />
						{/if}
						{#if passwordError}
							<p id="recover-password-error" class="mt-1 text-xs" style="color: #dc2626;">
								{passwordError}
							</p>
						{/if}
					</div>
					<div>
						<label for="recover-password-confirmation" class="block text-sm font-medium mb-1.5">
							Passwort bestätigen
						</label>
						<input
							id="recover-password-confirmation"
							data-testid="recover-password-confirmation"
							disabled={!ready}
							type="password"
							bind:value={passwordConfirmation}
							oninput={() =>
								(serverFieldErrors = { ...serverFieldErrors, password_confirmation: '' })}
							autocomplete="new-password"
							class="w-full rounded-lg px-4 py-2.5 text-sm outline-none"
							style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
							aria-invalid={confirmationError ? 'true' : undefined}
							aria-describedby={confirmationError ? 'recover-confirmation-error' : undefined}
						/>
						{#if confirmationError}
							<p id="recover-confirmation-error" class="mt-1 text-xs" style="color: #dc2626;">
								{confirmationError}
							</p>
						{/if}
					</div>
					<button
						type="submit"
						{disabled}
						class="w-full rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
						style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
						data-testid="recover-password-submit"
					>
						{action === 'password' ? 'Wird gespeichert …' : 'Passwort festlegen'}
					</button>
				</form>
			{/if}
		{/if}
	</section>
</div>

<style>
	.auth-background {
		background:
			radial-gradient(ellipse at 20% 50%, rgba(6, 182, 212, 0.08) 0%, transparent 50%),
			var(--surface-base);
	}
</style>
