<script lang="ts">
	import type { SeriesLogo } from '#lib/api/series.js';
	import { seriesMonogram } from '#lib/collection/monogram.js';

	interface Props {
		series_name: string;
		logo: SeriesLogo | null | undefined;
	}

	let { series_name, logo }: Props = $props();

	// The colours belong to the logo and stay the same in both application themes.
	const STAGES = {
		dark: 'background: #000000; color: #cbd5e1;',
		light: 'background: #ffffff; color: #1f2937;'
	} satisfies Record<SeriesLogo['backdrop'], string>;

	let loadedSrc = $state<string | null>(null);
	let failedSrc = $state<string | null>(null);
	const src = $derived(logo && logo.asset_path !== failedSrc ? logo.asset_path : null);
	const loaded = $derived(src !== null && src === loadedSrc);
</script>

<!-- Decorative: the series name is always rendered as text next to it. -->
<span
	class="relative flex h-36 w-full items-center justify-center overflow-hidden"
	style={STAGES[logo?.backdrop ?? 'dark']}
	aria-hidden="true"
	data-testid="series-logo"
>
	{#if !loaded}
		<span class="text-4xl font-bold tracking-widest" data-testid="series-monogram">
			{seriesMonogram(series_name)}
		</span>
	{/if}
	{#if src}
		<img
			{src}
			alt=""
			width="640"
			height="256"
			class="absolute inset-0 h-full w-full object-contain p-3 {loaded ? '' : 'opacity-0'}"
			onload={() => (loadedSrc = src)}
			onerror={() => (failedSrc = src)}
			data-testid="series-logo-image"
		/>
	{/if}
</span>
