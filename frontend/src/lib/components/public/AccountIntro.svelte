<script lang="ts">
	import AlphaBadge from './AlphaBadge.svelte';
	import CoverArt from './CoverArt.svelte';
	import { featured, seriesPreviews } from './featured.svelte.js';
	const previews = seriesPreviews();
</script>

<aside aria-label="Unterstützte Serien">
	<div class="motif"><CoverArt {previews} /></div>
	<div class="content">
		<AlphaBadge />
		<h2>Zwei Hauptserien zum Start</h2>
		<p>
			Sammle und tausche Hefte von {featured[0].name} und {featured[1].name}. In der Alpha sind
			jeweils nur die Hauptserien verfügbar. Spin-offs und Miniserien sind noch nicht dabei.
		</p>
	</div>
</aside>

<style>
	aside {
		border-radius: 12px;
		background: var(--paper);
		overflow: hidden;
		grid-column: 1;
		grid-row: 1;
	}
	.content {
		display: grid;
		justify-items: start;
		gap: 0.75rem;
		padding: 1.75rem 2.125rem 2rem;
		color: var(--text-secondary);
	}
	h2 {
		color: var(--text-primary);
	}
	@media (width < 58rem) {
		aside {
			grid-area: auto;
		}
		.motif,
		h2 {
			display: none;
		}
		.content {
			font-size: 1rem;
			padding: 1rem;
			gap: 0.5rem;
		}
	}
</style>
