<script lang="ts">
	import CoverCard from './CoverCard.svelte';
	import type { CollectionEntry } from '#lib/api/collection.js';
	import { collectionRowKey } from '#lib/collection/collection-list.svelte.js';
	import { isIssueRead } from '#lib/collection/reading.js';

	interface Props {
		items: CollectionEntry[];
		loading?: boolean;
		empty_message?: string;
		read_novel_ids?: ReadonlySet<number> | null;
		onselect?: (entry: CollectionEntry) => void;
	}

	let {
		items,
		loading = false,
		empty_message = 'Keine Hefte gefunden.',
		read_novel_ids = null,
		onselect
	}: Props = $props();

	let grid = $state<HTMLElement>();

	export function focusItem(index: number) {
		grid?.querySelectorAll<HTMLElement>('[role="button"]')[index]?.focus();
	}
</script>

{#if loading}
	<div class="shelf" data-testid="cover-grid-skeleton">
		{#each Array(12) as _, i (i)}
			<div class="animate-pulse">
				<div class="aspect-[2/3] rounded-lg" style="background: var(--glass-border);"></div>
				<div class="h-3 mt-1 rounded" style="background: var(--glass-border); width: 80%;"></div>
			</div>
		{/each}
	</div>
{:else if items.length === 0}
	<div class="glass-elevated p-8 rounded-lg text-center" data-testid="cover-grid-empty">
		<p style="color: var(--text-secondary);">{empty_message}</p>
	</div>
{:else}
	<div class="shelf" bind:this={grid} data-testid="cover-grid">
		{#each items as entry, index (collectionRowKey(entry))}
			<!-- Only the fixed-ratio cover may be skipped. Caption heights determine scroll position. -->
			<CoverCard
				{entry}
				priority={index === 0}
				read={isIssueRead(entry, read_novel_ids)}
				onclick={() => onselect?.(entry)}
			/>
		{/each}
	</div>
{/if}
