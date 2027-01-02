<script lang="ts">
	import { tick } from 'svelte';
	import { chooseTheme, getTheme } from '#lib/theme.svelte.js';

	const CHOICES = [
		{
			value: 'system',
			label: 'System',
			icon: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4'
		},
		{
			value: 'light',
			label: 'Hell',
			icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2m-7.07-17.07 1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'
		},
		{ value: 'dark', label: 'Dunkel', icon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }
	] as const;

	const theme = getTheme();
	const current = $derived(CHOICES.find(({ value }) => value === theme.choice)!);
	let open = $state(false);
	let container = $state<HTMLDivElement>();
	let button = $state<HTMLButtonElement>();

	async function toggle() {
		open = !open;
		if (!open) return;
		await tick();
		container?.querySelector<HTMLInputElement>('input:checked')?.focus();
	}

	function leavesMenu(target: EventTarget | null): boolean {
		return target instanceof Node && !container?.contains(target);
	}

	function closeWithEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		open = false;
		button?.focus();
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (leavesMenu(event.target)) open = false;
	}}
/>

<!-- On narrow screens the menu belongs to the header, like the notifications. -->
<div
	bind:this={container}
	class="md:relative"
	onfocusout={(event) => {
		if (leavesMenu(event.relatedTarget)) open = false;
	}}
>
	<button
		bind:this={button}
		type="button"
		onclick={toggle}
		class="block p-2 rounded-lg transition-colors cursor-pointer"
		style="color: var(--text-secondary);"
		aria-label={`Farbschema, aktuell ${current.label}`}
		aria-expanded={open}
		aria-controls="theme-menu"
		aria-haspopup="dialog"
		data-testid="theme-button"
	>
		<svg
			xmlns="http://www.w3.org/2000/svg"
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={current.icon}></path>
		</svg>
		<span class="theme-label" aria-hidden="true">{current.label}</span>
	</button>

	{#if open}
		<div
			id="theme-menu"
			role="dialog"
			aria-labelledby="theme-menu-title"
			tabindex="-1"
			onkeydown={closeWithEscape}
			class="absolute right-4 top-14 z-50 w-44 rounded-xl border border-(--glass-border) bg-(--surface-raised) p-3 shadow-xl md:right-0 md:top-12"
			data-testid="theme-menu"
		>
			<fieldset>
				<legend id="theme-menu-title" class="mb-1 font-semibold">Farbschema</legend>
				{#each CHOICES as { value, label } (value)}
					<label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
						<input
							type="radio"
							name="theme"
							{value}
							checked={theme.choice === value}
							onchange={() => chooseTheme(value)}
							class="h-4 w-4 cursor-pointer"
						/>
						{label}
					</label>
				{/each}
			</fieldset>
		</div>
	{/if}
</div>
