<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { reauthenticateWithPassword } from '#lib/api/account-erasure.js';
	import { startOAuth, type OAuthProvider } from '#lib/api/auth.js';
	import TwoFactorCodeInput from '#lib/components/auth/TwoFactorCodeInput.svelte';
	import { passkeysSupported } from '#lib/passkeys/browser.js';
	import { confirmWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { PasskeyCancelled, passkeyErrorMessage } from '#lib/passkeys/errors.js';
	import { twoFactorErrorMessage } from '#lib/two-factor/errors.js';
	import { rememberReauthReturn, type ReauthReturnPage } from '#lib/utils/reauth-return.js';

	interface Methods {
		password: boolean;
		google: boolean;
		github: boolean;
		passkey?: boolean;
		two_factor?: boolean;
	}

	let {
		id,
		description,
		methods,
		returnPage,
		disabled = false,
		busy = $bindable(false),
		onstart,
		onconfirmed,
		onerror
	}: {
		/** Prefix of the element and test IDs. */
		id: string;
		description: string;
		methods: Methods;
		returnPage: ReauthReturnPage;
		disabled?: boolean;
		busy?: boolean;
		onstart: () => void;
		onconfirmed: () => Promise<void>;
		onerror: (message: string) => void;
	} = $props();

	let password = $state('');
	let code = $state('');
	let supported = $state(true);
	let disposed = false;

	onMount(() => {
		supported = passkeysSupported();
	});
	onDestroy(() => {
		disposed = true;
		password = code = '';
	});

	async function confirm(request: () => Promise<void>, describe: (cause: unknown) => string) {
		busy = true;
		onstart();
		try {
			await request();
			if (!disposed) await onconfirmed();
		} catch (cause) {
			if (!disposed) onerror(describe(cause));
		} finally {
			password = code = '';
			busy = false;
		}
	}

	const confirmPassword = () =>
		confirm(
			() => reauthenticateWithPassword(password, code),
			(cause) => twoFactorErrorMessage(cause, 'Die Bestätigung ist fehlgeschlagen.')
		);

	const confirmPasskey = () =>
		confirm(confirmWithPasskey, (cause) =>
			cause instanceof PasskeyCancelled
				? 'Die Bestätigung wurde abgebrochen. Du kannst es erneut versuchen.'
				: passkeyErrorMessage(cause)
		);

	async function confirmProvider(provider: OAuthProvider) {
		busy = true;
		onstart();
		try {
			const url = await startOAuth(provider, 'reauth');
			if (disposed) return;
			rememberReauthReturn(returnPage);
			window.location.assign(url);
		} catch (cause) {
			if (disposed) return;
			onerror(
				cause instanceof Error ? cause.message : 'Die Anmeldung konnte nicht bestätigt werden.'
			);
			busy = false;
		}
	}
</script>

<section
	class="glass-elevated space-y-4 rounded-xl p-6"
	aria-labelledby="{id}-reauth-heading"
	data-testid="{id}-reauth"
>
	<h2 id="{id}-reauth-heading" class="text-lg font-semibold">Anmeldung bestätigen</h2>
	<p>{description}</p>
	{#if methods.password}
		<form
			class="space-y-3"
			onsubmit={(event) => {
				event.preventDefault();
				void confirmPassword();
			}}
		>
			<label for="{id}-password" class="block">Aktuelles Passwort</label>
			<input
				id="{id}-password"
				class="input w-full"
				type="password"
				autocomplete="current-password"
				bind:value={password}
				disabled={busy || disabled}
				required
			/>
			{#if methods.two_factor}
				<TwoFactorCodeInput id="{id}-code" bind:value={code} disabled={busy || disabled} />
			{/if}
			<button
				type="submit"
				class="btn variant-filled"
				disabled={busy || disabled || !password || (methods.two_factor && !code.trim())}
				data-testid="{id}-confirm-password"
			>
				Anmeldung bestätigen
			</button>
		</form>
	{/if}
	{#if (methods.passkey && supported) || methods.google || methods.github}
		<div class="flex flex-wrap gap-3">
			{#if methods.passkey && supported}<button
					type="button"
					class="btn variant-soft"
					disabled={busy || disabled}
					onclick={confirmPasskey}
					data-testid="{id}-confirm-passkey"
				>
					Mit Passkey bestätigen
				</button>{/if}
			{#if methods.google}<button
					type="button"
					class="btn variant-soft"
					disabled={busy || disabled}
					onclick={() => confirmProvider('google')}
				>
					Mit Google bestätigen
				</button>{/if}
			{#if methods.github}<button
					type="button"
					class="btn variant-soft"
					disabled={busy || disabled}
					onclick={() => confirmProvider('github')}
				>
					Mit GitHub bestätigen
				</button>{/if}
		</div>
	{/if}
	{#if methods.passkey && !supported}
		<p>
			Dieser Browser unterstützt keine Passkeys. Öffne LILLY dafür in einem aktuellen Browser auf
			einem Gerät mit deinem Passkey.
		</p>
	{/if}
</section>
