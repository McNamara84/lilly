<script lang="ts">
	import type { CollectionEntry } from '#lib/api/collection.js';
	import {
		coverEditionNote,
		issueNumberLabel,
		numberedEditionLabel
	} from '#lib/collection/editions.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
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
	const statusMark = $derived(
		entry.status === 'duplicate' || entry.status === 'wanted' ? statusLabel : null
	);
	const edition = $derived(numberedEditionLabel(entry, entry.status));
	const editionText = $derived(
		isMissing ? edition : `${edition} · Exemplar ${entry.copy_number ?? '–'}`
	);
	const seriesName = $derived(featureFor(entry.series_name)?.name ?? entry.series_name);
	const caption = $derived(`${seriesName} · Heft ${issueNumberLabel(entry)}`);
	// Keep visible labels in DOM order so voice control can match the complete card text.
	const accessibleName = $derived(
		[
			coverMissing
				? `#${issueNumberLabel(entry)} Kein Cover`
				: coverEditionNote(entry.cover_edition),
			`#${issueNumberLabel(entry)}`,
			read ? 'Gelesen' : null,
			!isMissing ? entry.condition_grade : null,
			statusMark,
			entry.sync_state === 'pending'
				? 'Ausstehend'
				: entry.sync_state === 'conflict'
					? 'Konflikt'
					: null,
			caption,
			entry.title,
			edition ? editionText : null,
			`Status: ${statusLabel}`,
			!edition ? `Exemplar ${entry.copy_number ?? '–'}` : null,
			seriesName !== entry.series_name ? entry.series_name : null
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

<!-- The role and tabindex are both conditional on the interactive prop. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="cover-card relative {sizeClasses} {interactive ? 'cursor-pointer' : ''}"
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
	<!-- The marks are placed inside the cover, so that they never lie on the title below it. -->
	<div
		class={[
			'relative aspect-[2/3] rounded-lg overflow-hidden [content-visibility:auto]',
			!isMissing && 'bg-gray-800'
		]}
		data-testid="cover-marks"
	>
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

		<div class="absolute top-1 left-1 flex flex-col items-start gap-1 text-xs font-bold">
			<span
				class="px-1.5 py-0.5 rounded"
				style="background: var(--glass); backdrop-filter: blur(8px); color: var(--text-primary);"
			>
				#{issueNumberLabel(entry)}
			</span>
			{#if read}
				<span
					class="rounded px-1 py-0.5"
					style="background-color: var(--color-status-read); color: #000;"
					data-testid="read-badge"
				>
					<span aria-hidden="true">✓</span> Gelesen
				</span>
			{/if}
		</div>

		<!-- The bottom edge belongs to the note about a cover from another edition. -->
		<div class="absolute top-1 right-1 flex flex-col items-end gap-1 text-xs font-bold">
			{#if entry.condition_grade && !isMissing}
				<span
					class="px-1.5 py-0.5 rounded"
					style="background-color: var(--color-condition-{entry.condition_grade.toLowerCase()}); color: #000;"
				>
					{entry.condition_grade}
				</span>
			{/if}
			{#if statusMark}
				<span
					class="px-1 py-0.5 rounded"
					style="background-color: var(--color-status-{entry.status}); color: #000;"
					data-testid="status-mark"
				>
					{statusMark}
				</span>
			{/if}
			{#if entry.sync_state === 'pending' || entry.sync_state === 'conflict'}
				<span
					class="rounded px-1 py-0.5"
					style="background: var(--surface-raised); color: var(--text-primary);"
					data-testid="sync-state"
				>
					{entry.sync_state === 'pending' ? 'Ausstehend' : 'Konflikt'}
				</span>
			{/if}
		</div>

		{#if entry.status === 'owned'}
			<div
				class="absolute bottom-0 left-0 right-0 h-0.5"
				style="background: var(--color-status-owned); box-shadow: 0 0 8px var(--color-status-owned);"
			></div>
		{/if}
	</div>

	<span class="tagline block mt-2">{caption}</span>
	<p class="issue-name mt-2 text-left" style="color: var(--text-secondary);" title={entry.title}>
		{entry.title}
	</p>
	{#if edition}
		<p
			class="mt-1 text-left text-sm"
			style="color: var(--text-tertiary);"
			data-testid="edition-label"
		>
			{editionText}
		</p>
	{/if}
</div>
