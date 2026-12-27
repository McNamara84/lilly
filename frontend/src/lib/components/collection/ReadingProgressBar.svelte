<script lang="ts">
	interface Props {
		series_name: string;
		read_count: number;
		published_count: number;
		progress_percent: number | null;
	}

	let { series_name, read_count, published_count, progress_percent }: Props = $props();

	const progress = $derived(
		published_count > 0 && progress_percent !== null
			? Math.min(100, Math.max(0, progress_percent))
			: null
	);
</script>

<!-- Stripes and wording distinguish reading from collection progress without relying on colour. -->
<div class="mb-4" data-testid="reading-progress-bar">
	<div class="mb-1 flex flex-wrap items-center justify-between gap-x-3">
		<span class="text-sm font-medium" style="color: var(--text-primary);">{series_name}</span>
		<span class="text-right text-xs" style="color: var(--text-tertiary);">
			{#if progress === null}
				Noch keine erschienenen Romane bekannt
			{:else}
				{read_count} von {published_count} gelesen — {progress.toFixed(1)}%
			{/if}
		</span>
	</div>

	{#if progress !== null}
		<div
			class="h-2 w-full overflow-hidden rounded-full"
			style="background: var(--glass-border);"
			role="progressbar"
			aria-valuenow={progress}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-label="Lesefortschritt {series_name}: {read_count} von {published_count} erschienenen Romanen, {progress.toFixed(
				1
			)}% gelesen"
		>
			<div
				class="h-full rounded-full transition-all duration-700 ease-out"
				style="width: {progress}%; background: repeating-linear-gradient(135deg, var(--color-status-read) 0 6px, color-mix(in srgb, var(--color-status-read) 55%, black) 6px 12px);"
			></div>
		</div>
	{/if}
</div>
