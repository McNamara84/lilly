<script lang="ts">
	import {
		COLLECTION_STATUS_PRESENTATION,
		type SeriesGridStatus
	} from '#lib/collection/series-grid.js';
	import OtherEditionIcon from './OtherEditionIcon.svelte';

	interface Props {
		show_reading?: boolean;
		show_other_editions?: boolean;
	}

	let { show_reading = false, show_other_editions = false }: Props = $props();

	const statuses = $derived<SeriesGridStatus[]>([
		'owned',
		'duplicate',
		...(show_other_editions ? (['other_edition'] as const) : []),
		'wanted',
		'missing'
	]);
</script>

<ul
	class="flex flex-wrap gap-x-4 gap-y-2 text-xs"
	style="color: var(--text-secondary);"
	aria-label={show_reading
		? 'Legende der Sammlungszustände und des Lesestatus'
		: 'Legende der Sammlungszustände'}
	data-testid="collection-status-legend"
>
	{#each statuses as status (status)}
		<li class="flex items-center gap-1.5" data-testid={`legend-${status}`}>
			<span
				class="inline-flex h-5 w-5 items-center justify-center rounded text-[9px] font-bold"
				class:border={status === 'missing'}
				class:border-dashed={status === 'missing'}
				style={status === 'missing'
					? 'border-color: var(--glass-border); color: var(--text-secondary);'
					: status === 'other_edition'
						? 'background: var(--surface-raised); border: 2px solid var(--color-status-owned); color: var(--text-primary);'
						: `background: var(--color-status-${status}); color: #000;`}
				aria-hidden="true"
			>
				{COLLECTION_STATUS_PRESENTATION[status].abbreviation}
			</span>
			{#if status === 'other_edition'}<OtherEditionIcon />{/if}
			{COLLECTION_STATUS_PRESENTATION[status].label}
		</li>
	{/each}
	{#if show_reading}
		<li class="flex items-center gap-1.5" data-testid="legend-read">
			<span
				class="inline-flex h-5 w-5 items-center justify-center rounded bg-black text-[10px] text-white"
				aria-hidden="true"
			>
				✓
			</span>
			Gelesen
		</li>
	{/if}
</ul>
