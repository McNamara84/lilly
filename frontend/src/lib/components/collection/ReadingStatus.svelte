<script lang="ts">
	import type { NovelReadingStatus } from '#lib/api/reading.js';
	import type { Novel } from '#lib/api/series.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import ReadingToggle from './ReadingToggle.svelte';

	interface Props {
		/** Novels of one issue. Issues stored offline by an earlier version lack them. */
		novels?: Novel[];
		/** Null while the status is unknown, for example after a failed request. */
		read_novel_ids: ReadonlySet<number> | null;
		onsaved: (saved: NovelReadingStatus) => void;
	}

	let { novels = [], read_novel_ids, onsaved }: Props = $props();

	const offlineStatus = getOfflineStatus();
	const hintId = $props.id();

	const several = $derived(novels.length > 1);
	const unavailable = $derived(!offlineStatus.online || read_novel_ids === null);
	const hint = $derived(
		!offlineStatus.online
			? 'Der Lesestatus benötigt eine Internetverbindung.'
			: read_novel_ids === null || novels.length === 0
				? 'Der Lesestatus ist gerade nicht verfügbar.'
				: 'Wird sofort gespeichert und ändert deine Sammlung nicht.' +
					(several ? ' Das Heft gilt als gelesen, sobald du alle Romane gelesen hast.' : '')
	);
</script>

<div class="space-y-2">
	{#each novels as novel (novel.id)}
		<ReadingToggle
			novel_id={novel.id}
			label={several ? `Gelesen: ${novel.title}` : 'Gelesen'}
			read={read_novel_ids?.has(novel.id) ?? false}
			{unavailable}
			described_by={hintId}
			{onsaved}
		/>
	{/each}
</div>
<p
	id={hintId}
	class="mt-1 text-[10px]"
	style="color: var(--text-tertiary);"
	data-testid="reading-hint"
>
	{hint}
</p>
