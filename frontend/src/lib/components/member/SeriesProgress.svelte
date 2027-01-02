<script lang="ts">
	import { resolve } from '$app/paths';
	import type { SeriesStats } from '#lib/api/collection.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	import SeriesProgressBar from '#lib/components/collection/SeriesProgressBar.svelte';
	let { series }: { series: SeriesStats[] } = $props();
</script>

{#each series as s (s.series_id)}
	<a
		class="progress-row"
		href={resolve(`collection?series_slug=${encodeURIComponent(s.series_slug)}`)}
	>
		<SeriesProgressBar
			series_name={featureFor(s.series_name)?.name ?? s.series_name}
			owned_count={s.owned_count}
			total_count={s.total_in_series}
			progress_percent={s.progress_percent}
			duplicate_count={s.duplicate_count}
			editions={s.editions}
			unknown_edition_copies={s.unknown_edition_copies}
		/>

		<img class="ink-icon" src="/member/chevron.svg" alt="" />
	</a>
{/each}

<style>
	.progress-row:hover {
		text-decoration: underline;
	}
	.progress-row {
		display: flex;
		gap: 1rem;
		align-items: center;
		justify-content: space-between;
	}
	.progress-row + .progress-row {
		padding-top: 1rem;
		border-top: 1px solid var(--glass-border);
	}
	.progress-row :global([data-testid='series-progress-bar']) {
		flex: 1;
		margin: 0;
	}
	.progress-row :global([data-testid='series-progress-bar'] > div:first-child) {
		display: grid;
		gap: 0.2rem;
		margin-bottom: 0.5rem;
	}
	.progress-row :global([data-testid='series-progress-bar'] > div:first-child > span:first-child) {
		font-size: 1.125rem;
		font-weight: 700;
	}
	.progress-row :global([data-testid='series-progress-bar'] > div:first-child > span) {
		text-align: left;
	}
	.progress-row :global(.track) {
		max-width: 18.125rem;
	}
	.progress-row :global(.track > div) {
		background: var(--link) !important;
	}
	.progress-row:nth-child(odd) :global(.track > div) {
		background: var(--jade) !important;
	}
</style>
