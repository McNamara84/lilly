<script lang="ts">
	interface Props {
		page: number;
		total_pages: number;
		loading: boolean;
		onselect: (page: number) => void;
		testid: string;
	}

	let { page, total_pages, loading, onselect, testid }: Props = $props();
</script>

{#snippet button(label: string, target: number)}
	<button
		type="button"
		class="cursor-pointer underline disabled:cursor-default disabled:no-underline disabled:opacity-50"
		disabled={loading || target < 1 || target > total_pages}
		onclick={() => onselect(target)}
	>
		{label}
	</button>
{/snippet}

{#if total_pages > 1}
	<nav
		class="mt-8 flex items-center justify-center gap-4 text-sm"
		aria-label="Seiten-Navigation"
		data-testid={testid}
	>
		{@render button('Zurück', page - 1)}
		<span>Seite {page} von {total_pages}</span>
		{@render button('Weiter', page + 1)}
	</nav>
{/if}
