<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { LoginResponse } from '#lib/api/auth.js';
	import { finishTwoFactorLogin } from '#lib/api/two-factor.js';
	import TwoFactorCodeInput from '#lib/components/auth/TwoFactorCodeInput.svelte';
	import { errorMessage } from '#lib/errors/index.js';

	let {
		onsignedin,
		onrestart
	}: {
		onsignedin: (result: LoginResponse) => Promise<void>;
		/** The password has to be entered again, with a reason unless the user asked for it. */
		onrestart: (message: string) => void;
	} = $props();

	let code = $state('');
	let error = $state('');
	let busy = $state(false);
	let input = $state<HTMLInputElement>();

	onMount(() => input?.focus());

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		error = '';
		try {
			await onsignedin(await finishTwoFactorLogin(code));
		} catch (cause) {
			const message = errorMessage(cause, 'Die Anmeldung hat nicht geklappt.');
			if ((cause as { code?: string } | null)?.code === 'TWO_FACTOR_CHALLENGE_INVALID') {
				onrestart(message);
				return;
			}
			error = message;
			code = '';
		} finally {
			busy = false;
		}
		if (!error) return;
		// Only now is the field enabled again and can take the focus.
		await tick();
		input?.focus();
	}
</script>

<form class="space-y-4" onsubmit={submit} data-testid="two-factor-login">
	<h2 class="text-lg font-semibold">Zweiter Schritt</h2>
	<p class="text-sm" style="color: var(--text-secondary);">
		Dein Passwort stimmt. Gib jetzt den Code aus deiner Authenticator-App ein.
	</p>
	{#if error}
		<p
			role="alert"
			class="text-sm"
			style="color: var(--color-error-foreground);"
			data-testid="two-factor-login-error"
		>
			{error}
		</p>
	{/if}
	<TwoFactorCodeInput id="login-code" bind:value={code} bind:input disabled={busy} />
	<button
		type="submit"
		class="btn variant-filled w-full"
		disabled={busy || !code.trim()}
		data-testid="two-factor-login-submit"
	>
		{busy ? 'Wird geprüft …' : 'Anmelden'}
	</button>
	<button
		type="button"
		class="btn variant-soft w-full"
		disabled={busy}
		onclick={() => onrestart('')}
		data-testid="two-factor-login-restart"
	>
		Zurück zur Anmeldung
	</button>
</form>
