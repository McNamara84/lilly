<script lang="ts">
	/** Takes the place of a page that has nothing to show. */
	interface Props {
		heading: string;
		text: string;
		/** Offers "Erneut versuchen". Leave it out if trying again cannot help. */
		onretry?: () => void;
		testid: string;
	}

	let { heading, text, onretry, testid }: Props = $props();
</script>

<section class="glass-elevated mx-auto max-w-2xl rounded-lg p-8 text-center" data-testid={testid}>
	<h1 class="text-2xl font-bold">{heading}</h1>
	<p
		class="mt-2 text-sm"
		style="color: var(--text-secondary);"
		role={onretry ? 'alert' : undefined}
	>
		{text}
	</p>
	{#if onretry}
		<button
			type="button"
			class="mt-4 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold"
			style="background: var(--color-brand-500); color: #000;"
			onclick={onretry}
		>
			Erneut versuchen
		</button>
	{/if}
</section>
