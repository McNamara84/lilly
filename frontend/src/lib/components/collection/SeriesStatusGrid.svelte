<script lang="ts">
	import type { CollectionEntry } from '#lib/api/collection.js';
	import type { Issue } from '#lib/api/series.js';
	import { editionLabel, isCopy, issueNumberLabel } from '#lib/collection/editions.js';
	import { isIssueRead } from '#lib/collection/reading.js';
	import {
		buildSeriesGridItems,
		COLLECTION_STATUS_PRESENTATION,
		type SeriesGridItem,
		type SeriesGridStatus
	} from '#lib/collection/series-grid.js';
	import CollectionStatusLegend from './CollectionStatusLegend.svelte';
	import OtherEditionIcon from './OtherEditionIcon.svelte';

	interface Props {
		issues: Issue[];
		entries: CollectionEntry[];
		/** Null hides reading information, for example when it could not be loaded. */
		read_novel_ids?: ReadonlySet<number> | null;
		onselect: (issue: Issue, entry: CollectionEntry | null, trigger: HTMLButtonElement) => void;
	}

	let { issues, entries, read_novel_ids = null, onselect }: Props = $props();
	const items = $derived(
		buildSeriesGridItems(issues, entries).map((item) => ({ ...item, label: statusText(item) }))
	);
	/** Null if the series has a single edition, so that there is nothing to distinguish. */
	const edition = $derived(
		issues[0]?.edition && !issues[0].edition.is_only ? issues[0].edition : null
	);
	const ownedCount = $derived(
		items.filter((item) => item.status === 'owned' || item.status === 'duplicate').length
	);
	const elsewhereCount = $derived(items.filter((item) => item.owned_elsewhere).length);
	const unknownCount = $derived(
		entries.filter((entry) => isCopy(entry) && entry.edition_specified === false).length
	);

	function statusText({ status, entry, owned_elsewhere }: SeriesGridItem): string {
		const { label } = COLLECTION_STATUS_PRESENTATION[status];
		if (!edition || status !== 'wanted' || !entry) return label;
		const wish = `${label}, ${editionLabel(entry, 'wanted')}`;
		return owned_elsewhere ? `${wish}, in anderer oder unbekannter Auflage vorhanden` : wish;
	}

	function cellStyle(status: SeriesGridStatus): string {
		if (status === 'other_edition') {
			return 'background: var(--surface-raised); color: var(--text-primary); border: 2px solid var(--color-status-owned);';
		}
		if (status === 'missing') {
			return 'background: var(--glass); color: var(--text-secondary); border: 2px dashed var(--glass-border);';
		}
		if (status === 'wanted') {
			return 'background: repeating-linear-gradient(135deg, var(--color-status-wanted), var(--color-status-wanted) 6px, color-mix(in srgb, var(--color-status-wanted) 65%, transparent) 6px, color-mix(in srgb, var(--color-status-wanted) 65%, transparent) 12px); color: #000; border: 2px solid var(--color-status-wanted);';
		}
		return `background: var(--color-status-${status}); color: #000; border: 2px solid var(--color-status-${status});`;
	}
</script>

<div data-testid="series-status-grid-container">
	{#if edition}
		<div class="mb-4 text-sm" style="color: var(--text-secondary);" data-testid="edition-progress">
			<p>
				{ownedCount} von {items.length} Heften der {edition.name} vorhanden{elsewhereCount > 0
					? `, ${elsewhereCount} weitere nur in anderer oder unbekannter Auflage`
					: ''}.
			</p>
			{#if unknownCount > 0}
				<p class="mt-1 text-xs">
					Exemplare unbekannter Auflage zählen zum Fortschritt der Serie, aber zu keiner einzelnen
					Auflage.
				</p>
			{/if}
		</div>
	{/if}
	<div
		class="grid gap-2 sm:gap-3"
		style="grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));"
		data-testid="series-status-grid"
	>
		{#each items as item (item.issue.id)}
			{@const presentation = COLLECTION_STATUS_PRESENTATION[item.status]}
			{@const read = isIssueRead(item.issue, read_novel_ids)}
			<button
				type="button"
				class="group relative aspect-square min-w-0 rounded-lg font-bold transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2"
				style={cellStyle(item.status)}
				aria-label={`Heft #${issueNumberLabel(item.issue)} ${presentation.abbreviation}: ${item.issue.title}. Status: ${item.label}.${read ? ' Gelesen.' : ''} Details öffnen.`}
				title={`${item.issue.title} — ${item.label}${read ? ', gelesen' : ''}`}
				onclick={(event) => onselect(item.issue, item.entry, event.currentTarget)}
				data-testid="series-status-cell"
				data-status={item.status}
				data-read={read}
			>
				<span
					class={item.issue.issue_number_end ? 'text-[10px] sm:text-xs' : 'text-sm sm:text-base'}
				>
					{issueNumberLabel(item.issue)}
				</span>
				<span
					class="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded bg-black/55 px-0.5 text-[8px] text-white"
					aria-hidden="true"
				>
					{presentation.abbreviation}
				</span>
				{#if item.owned_elsewhere}
					<span
						class="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded bg-black text-white"
						data-testid="other-edition-mark"
					>
						<OtherEditionIcon />
					</span>
				{/if}
				{#if read}
					<span
						class="absolute bottom-0.5 left-0.5 flex h-4 w-4 items-center justify-center rounded bg-black text-[10px] text-white"
						aria-hidden="true"
					>
						✓
					</span>
				{/if}
			</button>
		{/each}
	</div>

	<div class="mt-5">
		<CollectionStatusLegend
			show_reading={read_novel_ids !== null}
			show_other_editions={edition !== null}
		/>
	</div>
</div>
