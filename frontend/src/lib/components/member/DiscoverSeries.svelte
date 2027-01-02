<script lang="ts">
	import SeriesTile from '#lib/components/public/SeriesTile.svelte';
	import { featured, seriesPreviews } from '#lib/components/public/featured.svelte.js';
	const previews = seriesPreviews();
</script>

<h1>Entdecken</h1>
<p class="mt-2 mb-6">Stöbere in den Hauptserien und lerne andere Sammler kennen.</p>
<div class="grid md:grid-cols-2 gap-6 mb-8">
	{#each featured as series (series.name)}
		<SeriesTile {series} preview={previews[series.name]} />
	{/each}
</div>
