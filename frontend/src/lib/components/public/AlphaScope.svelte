<script lang="ts">
	import featured from './alpha-series.json';
	import { releases } from '#lib/changelog.js';
</script>

<p>
	In v{releases[0].version} kannst du nur die <strong>Hauptserien</strong> von
	<strong>{featured[0].name}</strong>
	und <strong>{featured[1].name}</strong> sammeln und tauschen.
	<span>
		<span class="whitespace-nowrap">Spin-offs</span> und Miniserien sind noch nicht dabei.
	</span>
</p>

<style>
	p {
		color: var(--text-secondary);
	}
	p > span {
		display: block;
	}
</style>
