<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Series } from '#lib/api/series.js';
	import type { CollectionQueryParams, SeriesStats } from '#lib/api/collection.js';
	import { serializeCollectionQuery } from '#lib/utils/collection-query.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	import SeriesLogo from '#lib/components/collection/SeriesLogo.svelte';

	let {
		series,
		stats,
		filters
	}: { series: Series[]; stats: SeriesStats[]; filters: CollectionQueryParams } = $props();
</script>

<nav aria-label="Schnellauswahl" class="picker">
	{#each series as item (item.id)}
		{const current = $derived(filters.series_slug === item.slug)}
		{const counts = $derived(stats.find((s) => s.series_id === item.id))}
		{const query = $derived(
			serializeCollectionQuery({
				...filters,
				series_slug: item.slug,
				edition: current ? filters.edition : undefined
			})
		)}
		<a href={resolve(`collection?${query}`)} aria-current={current ? 'true' : undefined}>
			<SeriesLogo series_name={item.name} logo={item.logo} />
			<div>
				<strong>{featureFor(item.name)?.name ?? item.name}</strong>
				{#if counts}
					<span>
						{counts.owned_count}
						{counts.total_in_series
							? `von ${counts.total_in_series.toLocaleString('de-DE')}`
							: 'gesammelt'}
					</span>
					{#if counts.progress_percent != null}
						<div class="meter"><div style:width={counts.progress_percent + '%'}></div></div>
					{/if}
				{:else if item.total_issues}<span>
						{item.total_issues.toLocaleString('de-DE')} Hefte
					</span>{/if}
			</div>
			<img
				src={current ? '/member/complete.svg' : '/member/chevron.svg'}
				class={current ? '' : 'ink-icon'}
				alt=""
			/>
		</a>
	{/each}
</nav>

<style>
	.picker {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1.5rem;
		margin-block: 1.4rem 0.8rem;
	}
	a {
		display: grid;
		grid-template-columns: 30% minmax(0, 1fr) auto;
		gap: clamp(0.65rem, 1.7vw, 1.5rem);
		align-items: center;
		padding: clamp(0.875rem, 1.7vw, 1.5rem);
		border: 1px solid var(--glass-border);
		border-radius: 0.75rem;
		background: var(--paper);
	}
	a:hover {
		border-color: var(--link);
	}
	a[aria-current] {
		background: var(--night);
		color: var(--on-night);
		--text-tertiary: var(--on-night-muted);
		--link: var(--gold);
		--surface-overlay: var(--night-track);
	}
	a :global([data-testid='series-logo']) {
		height: auto;
		aspect-ratio: 2.1;
		border-radius: 5px;
	}
	a :global([data-testid='series-logo-image']) {
		padding: 0.2rem;
	}
	strong {
		font: 700 clamp(1.25rem, 1.9vw, 1.625rem)/1.14 var(--serif);
		letter-spacing: -0.03em;
	}
	span {
		display: block;
		color: var(--text-tertiary);
		font-size: 1rem;
		margin-block: 0.375rem;
	}
	.meter {
		height: 0.5rem;
		overflow: hidden;
		border-radius: 0.5rem;
		background: var(--surface-overlay);
	}
	.meter div {
		height: 100%;
		background: var(--link);
		border-radius: inherit;
	}
	@media (width<54rem) {
		.picker {
			grid-template-columns: 1fr;
			gap: 0.625rem;
		}
		span {
			font-size: 0.94rem;
		}
		a {
			padding: 0.8rem;
		}
		strong {
			font-size: 1.15rem;
		}
	}
	@media (width<23rem) {
		a {
			grid-template-columns: 26% minmax(0, 1fr) auto;
			font-size: 0.94rem;
			padding: 0.65rem;
			gap: 0.5rem;
		}
	}
</style>
