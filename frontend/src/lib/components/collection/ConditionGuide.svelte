<script lang="ts">
	import { CONDITION_DEFINITIONS } from '#lib/collection/conditions.js';
</script>

<details>
	<summary>Alle Zustände von Z0 bis Z4</summary>
	<dl>
		{#each CONDITION_DEFINITIONS as grade (grade.value)}
			<dt>{grade.value} · <span>{grade.label}</span></dt>
			<dd>{grade.description}</dd>
		{/each}
	</dl>
</details>

<style>
	details {
		font-size: 1rem;
	}
	summary {
		padding-block: 0.675rem;
		color: var(--link);
		font-weight: 600;
		cursor: pointer;
	}
	dt {
		font-weight: bold;
		margin: 0.5rem 0 0.25rem;
	}
	dd {
		color: var(--text-secondary);
		margin-bottom: 1rem;
	}
</style>
