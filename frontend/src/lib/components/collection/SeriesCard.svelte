<script lang="ts">
	import type { SeriesReadingProgress } from '#lib/api/reading.js';
	import type { Series } from '#lib/api/series.js';
	import SeriesLogo from './SeriesLogo.svelte';

	interface Props {
		series: Series;
		progress?: SeriesReadingProgress;
		onselect: (series: Series) => void;
	}

	let { series, progress, onselect }: Props = $props();

	const STATUS_LABELS: Record<string, string | undefined> = {
		running: 'Laufend',
		completed: 'Abgeschlossen',
		cancelled: 'Eingestellt'
	};
	const statusLabel = $derived(STATUS_LABELS[series.status]);
</script>

<button
	type="button"
	class="series-card glass-elevated flex w-full cursor-pointer flex-col overflow-hidden text-left"
	onclick={() => onselect(series)}
	data-testid="series-card"
>
	<SeriesLogo series_name={series.name} logo={series.logo} />
	<span class="flex w-full flex-1 flex-col p-4">
		<h2 class="text-lg font-semibold" style="color: var(--text-primary);">{series.name}</h2>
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
					? 'Noch keine erschienenen Hefte bekannt'
					: `${progress.read_count} von ${progress.published_count} gelesen (${progress.progress_percent.toFixed(1)}%)`}
			</span>
		{/if}
	</span>
</button>

<style>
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
