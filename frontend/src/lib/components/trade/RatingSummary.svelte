<script lang="ts">
	import type { RatingSummary } from '#lib/api/trades.js';
	import { formatAverage } from '#lib/trades/ratings.js';

	let { summary }: { summary: RatingSummary } = $props();
</script>

<p class="text-xs" style="color: var(--text-secondary);" data-testid="rating-summary">
	{#if summary.reliability_average === null || summary.condition_accuracy_average === null}
		Noch keine Tauschbewertungen
	{:else}
		<img class="inline ink-icon" src="/member/star.svg" alt="" /> Zuverlässigkeit {formatAverage(
			summary.reliability_average
		)} von 5 · Zustandsangaben
		{formatAverage(summary.condition_accuracy_average)} von 5 ({summary.count}
		{summary.count === 1 ? 'Bewertung' : 'Bewertungen'})
	{/if}
</p>
