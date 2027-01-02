<script lang="ts">
	import ConditionGuide from './ConditionGuide.svelte';
	import { CONDITION_DEFINITIONS, type ConditionGrade } from '#lib/collection/conditions.js';
	import { radioGroupKeys } from '#lib/utils/radio-group.js';

	interface Props {
		value: ConditionGrade | null;
		onchange: (grade: ConditionGrade) => void;
		disabled?: boolean;
	}

	let { value, onchange, disabled = false }: Props = $props();
	const gradeInfo = $derived(CONDITION_DEFINITIONS.find((g) => g.value === value));
</script>

<div
	class="grid grid-cols-5 gap-2"
	role="radiogroup"
	aria-label="Zustandsbewertung"
	{@attach radioGroupKeys}
	data-testid="condition-chips"
>
	{#each CONDITION_DEFINITIONS as grade, index (grade.value)}
		{@const selected = value === grade.value}
		<button
			type="button"
			class="grade"
			role="radio"
			aria-checked={selected}
			tabindex={selected || (value === null && index === 0) ? 0 : -1}
			aria-label={`${grade.value}: ${grade.label}. ${grade.description}`}
			title={grade.description}
			{disabled}
			onclick={() => onchange(grade.value)}
			data-testid={`condition-chip-${grade.value}`}
		>
			<span class="font-bold">{grade.value}</span>
		</button>
	{/each}
</div>

{#if gradeInfo}
	<div class="grade-info" aria-live="polite">
		<strong>{gradeInfo.value} · {gradeInfo.label}</strong>
		<p>{gradeInfo.description}</p>
	</div>
{/if}
<ConditionGuide />

<style>
	.grade {
		min-height: 2.875rem;
		background: var(--surface-raised);
		border: 1px solid var(--field);
		border-radius: 0.5rem;
	}
	.grade:disabled {
		opacity: 0.55;
	}
	.grade[aria-checked='true'] {
		background: var(--text-primary);
		color: var(--surface-base);
	}
	.grade-info {
		background: var(--mint);
		padding: 0.75rem 0.875rem;
		margin-top: 0.625rem;
		border-radius: 0.5rem;
		font-size: 0.95rem;
		color: var(--text-secondary);
	}
	strong {
		color: var(--jade);
		font-size: 1.0625rem;
	}
</style>
