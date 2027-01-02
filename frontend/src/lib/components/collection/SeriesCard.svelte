<script lang="ts">
	import type { SeriesReadingProgress } from '#lib/api/reading.js';
	import IssueCover from './IssueCover.svelte';

	import type { Series, Issue } from '#lib/api/series.js';
	import { seriesStatusLabel } from '#lib/collection/series-status.js';
	import SeriesLogo from './SeriesLogo.svelte';

	interface Props {
		series: Series;
		first?: Issue;
		progress?: SeriesReadingProgress;
		onselect: (series: Series) => void;
	}

	let { series, first, progress, onselect }: Props = $props();

	const statusLabel = $derived(seriesStatusLabel(series.status));
</script>

<button
	type="button"
	class="series-card glass-elevated flex w-full cursor-pointer flex-col overflow-hidden text-left"
	onclick={() => onselect(series)}
	data-testid="series-card"
>
	<div class="identity">
		{#if first}
			<div aria-hidden="true">
				<IssueCover
					src={first.cover_local_path}
					cover_edition={first.cover_edition}
					issue_number={first.issue_number}
					issue_number_end={first.issue_number_end}
					title={first.title}
					class="w-full rounded-sm shadow-md aspect-[2/3]"
				/>
			</div>
		{/if}
		<SeriesLogo series_name={series.name} logo={series.logo} />
	</div>
	<span class="flex w-full flex-1 flex-col p-4">
		<h2 class="text-lg font-semibold" style="color: var(--text-primary);">
			{series.name}
		</h2>
		<span
			class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
			style="color: var(--text-secondary);"
		>
			{#if series.total_issues}
				<span>{`${series.total_issues} Hefte`}</span>
			{/if}
			{#if statusLabel}
				<span
					class="rounded-full px-2 py-0.5 text-xs"
					style="border: 1px solid currentColor;"
					data-testid="series-card-status"
				>
					{statusLabel}
				</span>
			{/if}
		</span>
		{#if progress}
			<span
				class="mt-2 text-xs"
				style="color: var(--text-tertiary);"
				data-testid="series-card-reading"
			>
				{progress.progress_percent === null
					? 'Noch keine erschienenen Romane bekannt'
					: `${progress.read_count} von ${progress.published_count} gelesen (${progress.progress_percent.toFixed(1)}%)`}
			</span>
		{/if}
	</span>
</button>

<style>
	.identity {
		display: flex;
		width: 100%;
		gap: 1rem;
		padding: 1rem 1rem 0;
		align-items: center;
	}
	.identity :global([data-testid='series-logo']) {
		border-radius: 0.375rem;
		height: auto;
		aspect-ratio: 2.1;
		min-width: 0;
	}
	.identity :global([data-testid='series-logo-image']) {
		padding: 0.375rem;
	}
	.identity > div {
		width: 33%;
		flex-shrink: 0;
	}

	.series-card {
		transition:
			border-color 150ms ease-out,
			translate 150ms ease-out;
	}

	.series-card:hover {
		border-color: var(--color-brand-500);
	}

	.series-card:focus-visible {
		outline: 3px solid var(--text-primary);
		outline-offset: 3px;
	}

	@media (prefers-reduced-motion: no-preference) {
		.series-card:hover {
			translate: 0 -2px;
		}
	}
</style>
