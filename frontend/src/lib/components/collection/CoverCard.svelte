<script lang="ts">
	import type { CollectionEntry } from '#lib/api/collection.js';
	import {
		coverEditionNote,
		issueNumberLabel,
		numberedEditionLabel
	} from '#lib/collection/editions.js';
	import IssueCover from './IssueCover.svelte';

	interface Props {
		entry: CollectionEntry;
		size?: 'sm' | 'md' | 'lg';
		interactive?: boolean;
		priority?: boolean;
		/** The signed-in user has read this issue, independently of the shown copy. */
		read?: boolean;
		onclick?: () => void;
	}

	let {
		entry,
		size = 'md',
		interactive = true,
		priority = false,
		read = false,
		onclick
	}: Props = $props();

	const sizeClasses = $derived(size === 'sm' ? 'w-24' : size === 'lg' ? 'w-48' : 'w-36');

	let coverMissing = $state(false);

	const isMissing = $derived(entry.status === 'missing');
	const statusLabel = $derived(
		isMissing
			? 'fehlend'
			: entry.status === 'owned'
				? 'Vorhanden'
				: entry.status === 'duplicate'
					? 'Doppelt'
					: 'Gesucht'
	);
	const edition = $derived(numberedEditionLabel(entry, entry.status));
	const editionText = $derived(
		isMissing ? edition : `${edition} · Exemplar ${entry.copy_number ?? '–'}`
	);
	// Keep visible labels in DOM order so voice control can match the complete card text.
	const accessibleName = $derived(
		[
			coverMissing
				? `#${issueNumberLabel(entry)} Kein Cover`
				: coverEditionNote(entry.cover_edition),
			`#${issueNumberLabel(entry)}`,
			read ? 'Gelesen' : null,
			!isMissing ? entry.condition_grade : null,
			entry.status === 'duplicate' ? 'Doppelt' : null,
			entry.sync_state === 'pending'
				? 'Ausstehend'
				: entry.sync_state === 'conflict'
					? 'Konflikt'
					: null,
			entry.title,
			edition ? editionText : null,
			`Status: ${statusLabel}`,
			!edition ? `Exemplar ${entry.copy_number ?? '–'}` : null,
			entry.series_name
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

<!-- The role and tabindex are both conditional on the interactive prop. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="relative rounded-lg overflow-hidden {sizeClasses} {interactive ? 'cursor-pointer' : ''}"
	style={isMissing ? 'border: 2px dashed var(--text-tertiary);' : ''}
	role={interactive ? 'button' : undefined}
	tabindex={interactive ? 0 : undefined}
	onclick={interactive ? onclick : undefined}
	onkeydown={interactive
		? (e: KeyboardEvent) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					onclick?.();
				}
			}
		: undefined}
	aria-label={accessibleName}
	data-testid="cover-card"
	data-entry-id={entry.id}
>
	<!-- Cover image -->
	<div class={['aspect-[2/3] rounded-lg overflow-hidden', !isMissing && 'bg-gray-800']}>
		<IssueCover
			src={entry.cover_local_path}
			cover_edition={entry.cover_edition}
			issue_number={entry.issue_number}
			issue_number_end={entry.issue_number_end}
			title={entry.title}
			series_name={entry.series_name}
			class="w-full h-full"
			{priority}
			faded={isMissing}
			bind:showing_placeholder={coverMissing}
		/>
	</div>

	<!-- Issue number pill (top-left) -->
	<span
		class="absolute top-1 left-1 px-1.5 py-0.5 text-[10px] font-bold rounded"
		style="background: var(--glass); backdrop-filter: blur(8px); color: var(--text-primary);"
	>
		#{issueNumberLabel(entry)}
	</span>

	{#if read}
		<span
			class="absolute top-7 left-1 rounded px-1 py-0.5 text-[10px] font-bold"
			style="background-color: var(--color-status-read); color: #000;"
			data-testid="read-badge"
		>
			<span aria-hidden="true">✓</span> Gelesen
		</span>
	{/if}

	<!-- Condition badge (top-right) -->
	{#if entry.condition_grade && !isMissing}
		<span
			class="absolute top-1 right-1 px-1.5 py-0.5 text-[10px] font-bold rounded"
			style="background-color: var(--color-condition-{entry.condition_grade.toLowerCase()}); color: #000;"
		>
			{entry.condition_grade}
		</span>
	{/if}

	<!-- Status indicator (bottom) -->
	{#if entry.status === 'owned'}
		<div
			class="absolute bottom-0 left-0 right-0 h-0.5"
			style="background: var(--color-status-owned); box-shadow: 0 0 8px var(--color-status-owned);"
		></div>
	{:else if entry.status === 'duplicate'}
		<span
			class="absolute bottom-1 right-1 px-1 py-0.5 text-[8px] font-bold rounded"
			style="background-color: var(--color-status-duplicate); color: #000;"
		>
			Doppelt
		</span>
	{:else if entry.status === 'wanted'}
		<span
			class="absolute bottom-1 right-1 w-2 h-2 rounded-full animate-pulse"
			style="background-color: var(--color-status-wanted);"
		></span>
	{/if}

	{#if entry.sync_state === 'pending' || entry.sync_state === 'conflict'}
		<span
			class="absolute bottom-1 left-1 rounded px-1 py-0.5 text-[8px] font-bold"
			style="background: var(--surface-raised); color: var(--text-primary);"
			data-testid="sync-state"
		>
			{entry.sync_state === 'pending' ? 'Ausstehend' : 'Konflikt'}
		</span>
	{/if}

	<!-- Title below cover -->
	<p
		class="mt-1 text-xs truncate text-center"
		style="color: var(--text-secondary);"
		title={entry.title}
	>
		{entry.title}
	</p>
	{#if edition}
		<p
			class="text-center text-[10px]"
			style="color: var(--text-tertiary);"
			data-testid="edition-label"
		>
			{editionText}
		</p>
	{/if}
</div>
