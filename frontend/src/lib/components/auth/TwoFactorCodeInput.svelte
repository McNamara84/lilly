<script lang="ts">
	let {
		id,
		value = $bindable(''),
		disabled = false,
		/** During the setup there are no recovery codes yet. */
		recovery = true,
		input = $bindable()
	}: {
		id: string;
		value?: string;
		disabled?: boolean;
		recovery?: boolean;
		input?: HTMLInputElement;
	} = $props();

	let useRecoveryCode = $state(false);

	function toggle() {
		useRecoveryCode = !useRecoveryCode;
		value = '';
		input?.focus();
	}
</script>

<div class="space-y-2">
	<label for={id} class="block text-sm font-medium">
		{useRecoveryCode ? 'Wiederherstellungscode' : 'Code aus der Authenticator-App'}
	</label>
	<input
		{id}
		bind:this={input}
		bind:value
		class="input w-full"
		type="text"
		inputmode={useRecoveryCode ? 'text' : 'numeric'}
		autocomplete={useRecoveryCode ? 'off' : 'one-time-code'}
		autocapitalize="characters"
		spellcheck="false"
		maxlength="32"
		placeholder={useRecoveryCode ? 'XXXX-XXXX-XXXX-XXXX' : '123456'}
		{disabled}
		required
		data-testid="two-factor-code"
	/>
	{#if recovery}
		<button
			type="button"
			class="min-h-11 cursor-pointer text-sm underline"
			{disabled}
			onclick={toggle}
			data-testid="two-factor-toggle-recovery"
		>
			{useRecoveryCode ? 'Code aus der App verwenden' : 'Wiederherstellungscode verwenden'}
		</button>
	{/if}
</div>
