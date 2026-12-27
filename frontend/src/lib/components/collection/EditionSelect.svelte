<script lang="ts">
	import type { CollectionStatus } from '#lib/api/collection.js';
	import type { IssueEdition } from '#lib/api/series.js';
	import {
		editionOptionLabel,
		uncertainEditionLabel,
		type EditionChoice
	} from '#lib/collection/editions.js';

	interface Props {
		id: string;
		options: IssueEdition[];
		value: EditionChoice;
		status: CollectionStatus;
		onchange: (choice: EditionChoice) => void;
	}

	let { id, options, value, status, onchange }: Props = $props();

	function handleChange(event: Event) {
		const selected = (event.currentTarget as HTMLSelectElement).value;
		onchange(selected === 'any' ? 'any' : Number(selected));
	}
</script>

<label for={id} class="block text-xs mt-4 mb-1" style="color: var(--text-tertiary);">Auflage</label>
<select
	{id}
	value={String(value)}
	onchange={handleChange}
	class="w-full rounded-lg p-2 text-sm"
	style="background: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
	data-testid="edition-select"
>
	<option value="any">{uncertainEditionLabel(status)}</option>
	{#each options as option (option.issue_id)}
		<option value={String(option.issue_id)}>{editionOptionLabel(option)}</option>
	{/each}
</select>
