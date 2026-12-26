<script lang="ts">
	let {
		label,
		busyLabel,
		busy = false,
		disabled = false,
		primary = false,
		testid,
		onclick
	}: {
		label: string;
		busyLabel: string;
		busy?: boolean;
		disabled?: boolean;
		primary?: boolean;
		testid: string;
		onclick: () => void;
	} = $props();
</script>

<button
	type="button"
	disabled={disabled || busy}
	{onclick}
	class="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
	style={primary
		? 'background-color: var(--color-brand-700); border: 1px solid transparent; color: white;'
		: 'background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);'}
	data-testid={testid}
>
	<svg
		width="16"
		height="16"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="8" cy="15" r="5"></circle>
		<path d="m11.5 11.5 9-9M16 7l3 3M18.5 4.5l2 2"></path>
	</svg>
	{busy ? busyLabel : label}
</button>
