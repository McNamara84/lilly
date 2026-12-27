<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		addToCollection,
		deleteCollectionEntry,
		fetchAllCollectionEntries,
		updateCollectionEntry,
		type CollectionEntry,
		type PersistedCollectionStatus
	} from '#lib/api/collection.js';
	import {
		fetchReadingProgress,
		fetchReadNovelIds,
		type NovelReadingStatus,
		type SeriesReadingProgress
	} from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import { fetchAllSeriesIssues, fetchSeries, type Issue, type Series } from '#lib/api/series.js';
	import type { ConditionGrade } from '#lib/collection/conditions.js';
	import IssueDetailSheet from '#lib/components/collection/IssueDetailSheet.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import SeriesCard from '#lib/components/collection/SeriesCard.svelte';
	import SeriesStatusGrid from '#lib/components/collection/SeriesStatusGrid.svelte';
	import { getAuthState } from '#lib/stores/auth.svelte.js';

	const auth = getAuthState();

	let seriesList = $state<Series[]>([]);
	let selectedSeries = $state<Series | null>(null);
	let issues = $state<Issue[]>([]);
	let entries = $state<CollectionEntry[]>([]);
	let selectedIssue = $state<Issue | null>(null);
	let selectedEntry = $state<CollectionEntry | null>(null);
	let selectedEntries = $state<CollectionEntry[]>([]);
	let loading = $state(true);
	let gridLoading = $state(false);
	let error = $state<string | null>(null);
	let sheetError = $state<string | null>(null);
	let toast = $state<string | null>(null);
	let toastTimeoutId: ReturnType<typeof setTimeout> | null = null;
	let detailTrigger: HTMLButtonElement | null = null;
	let seriesRequested = false;
	let readNovelIds = $state.raw<ReadonlySet<number> | null>(null);
	let readingProgress = $state.raw<SeriesReadingProgress[]>([]);
	const selectedProgress = $derived(progressOf(selectedSeries));

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			void goto(resolve('login'));
		} else if (auth.isAuthenticated && !seriesRequested) {
			seriesRequested = true;
			void loadSeries();
			void loadReadingProgress();
		}
	});

	$effect(() => {
		return () => {
			if (toastTimeoutId !== null) clearTimeout(toastTimeoutId);
		};
	});

	async function loadSeries() {
		loading = true;
		error = null;
		try {
			seriesList = await fetchSeries();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Serien konnten nicht geladen werden.';
		} finally {
			loading = false;
		}
	}

	function progressOf(series: Series | null) {
		return readingProgress.find((progress) => progress.series_id === series?.id);
	}

	// Reading data is an addition: its failure never blocks the collection grid.
	async function loadReadingProgress() {
		try {
			readingProgress = await fetchReadingProgress();
		} catch {
			readingProgress = [];
		}
	}

	async function loadReadNovels(series: Series) {
		readNovelIds = null;
		const loaded = await fetchReadNovelIds(series.slug).catch(() => null);
		if (selectedSeries?.id === series.id) readNovelIds = loaded;
	}

	function handleReadingSaved(saved: NovelReadingStatus) {
		readNovelIds = applyReadingStatus(readNovelIds, saved);
		const changed = saved.series_progress.map((progress) => progress.series_id);
		readingProgress = [
			...readingProgress.filter((progress) => !changed.includes(progress.series_id)),
			...saved.series_progress
		];
	}

	async function selectSeries(series: Series) {
		selectedSeries = series;
		void loadReadNovels(series);
		gridLoading = true;
		error = null;
		try {
			[issues, entries] = await Promise.all([
				fetchAllSeriesIssues(series.slug),
				fetchAllCollectionEntries(series.slug)
			]);
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Hefte konnten nicht geladen werden.';
		} finally {
			gridLoading = false;
		}
	}

	function returnToSeriesList() {
		selectedSeries = null;
		issues = [];
		entries = [];
		closeSheet(false);
	}

	function openDetails(issue: Issue, entry: CollectionEntry | null, trigger: HTMLButtonElement) {
		sheetError = null;
		selectedIssue = issue;
		selectedEntries = entries.filter((candidate) => candidate.issue_id === issue.id);
		selectedEntry = entry;
		detailTrigger = trigger;
	}

	function closeSheet(restoreFocus = true) {
		selectedIssue = null;
		selectedEntry = null;
		selectedEntries = [];
		sheetError = null;
		if (restoreFocus && detailTrigger) {
			const trigger = detailTrigger;
			queueMicrotask(() => trigger.focus());
		}
		detailTrigger = null;
	}

	function showToast(message: string) {
		if (toastTimeoutId !== null) clearTimeout(toastTimeoutId);
		toast = message;
		toastTimeoutId = setTimeout(() => {
			toast = null;
			toastTimeoutId = null;
		}, 2500);
	}

	async function handleSave(data: {
		issue_id: number;
		condition_grade?: ConditionGrade;
		status: PersistedCollectionStatus;
		notes: string;
		edition_label: string;
	}) {
		sheetError = null;
		try {
			if (selectedEntry) {
				const updated = await updateCollectionEntry(selectedEntry.id, {
					condition_grade: data.condition_grade,
					status: data.status,
					notes: data.notes,
					edition_label: data.edition_label
				});
				entries = entries.map((entry) => (entry.id === updated.id ? updated : entry));
				showToast(`Heft #${updated.issue_number} aktualisiert`);
			} else {
				const created = await addToCollection(data);
				entries = [...entries, created];
				showToast(`Heft #${created.issue_number} hinzugefügt`);
			}
			closeSheet();
		} catch (cause) {
			sheetError =
				cause instanceof Error ? cause.message : 'Eintrag konnte nicht gespeichert werden.';
		}
	}

	async function handleDelete() {
		if (!selectedEntry) return;
		sheetError = null;
		try {
			await deleteCollectionEntry(selectedEntry.id);
			const removedIssueNumber = selectedEntry.issue_number;
			entries = entries.filter((entry) => entry.id !== selectedEntry?.id);
			closeSheet();
			showToast(`Heft #${removedIssueNumber} entfernt`);
		} catch (cause) {
			sheetError = cause instanceof Error ? cause.message : 'Eintrag konnte nicht entfernt werden.';
		}
	}
</script>

<svelte:head>
	<title>Serienraster – LILLY</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	<div class={['mb-6 flex items-center gap-4', !selectedSeries && 'justify-center']}>
		{#if selectedSeries}
			<button
				type="button"
				onclick={returnToSeriesList}
				class="cursor-pointer text-sm"
				style="color: var(--text-secondary);"
				data-testid="back-button"
			>
				← Zurück
			</button>
		{/if}
		<h1 class="text-2xl font-bold" style="color: var(--text-primary);" data-testid="add-title">
			{selectedSeries ? selectedSeries.name : 'Serie wählen'}
		</h1>
	</div>

	{#if error}
		<div role="alert" class="glass-elevated mb-4 rounded-lg p-4" data-testid="error-message">
			<p style="color: var(--color-error);">{error}</p>
		</div>
	{/if}

	{#if !selectedSeries}
		{#if loading}
			<p data-testid="loading-indicator">Lade Serien …</p>
		{:else if seriesList.length === 0}
			<p style="color: var(--text-secondary);" data-testid="empty-state">
				Noch keine Serien verfügbar.
			</p>
		{:else}
			<ul class="series-grid" data-testid="series-selector">
				{#each seriesList as series (series.id)}
					<li class="flex">
						<SeriesCard {series} progress={progressOf(series)} onselect={selectSeries} />
					</li>
				{/each}
			</ul>
		{/if}
	{:else if gridLoading}
		<p data-testid="loading-indicator">Lade Hefte …</p>
	{:else if issues.length === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			Keine Hefte in dieser Serie.
		</p>
	{:else}
		<p class="mb-4 text-sm" style="color: var(--text-secondary);">
			Wähle ein Heft, um Lesestatus, Sammlungsstatus, Zustand und persönliche Notiz zu bearbeiten.
		</p>

		{#if selectedProgress}
			<section
				class="glass-elevated mb-6 rounded-lg p-4"
				aria-labelledby="reading-progress-heading"
			>
				<h2
					id="reading-progress-heading"
					class="mb-2 text-sm font-semibold"
					style="color: var(--text-primary);"
				>
					Lesefortschritt
				</h2>
				<ReadingProgressBar {...selectedProgress} />
			</section>
		{/if}

		<SeriesStatusGrid {issues} {entries} read_novel_ids={readNovelIds} onselect={openDetails} />
	{/if}
</div>

<IssueDetailSheet
	issue={selectedIssue}
	series_name={selectedSeries?.name}
	read_novel_ids={readNovelIds}
	onreadingsaved={handleReadingSaved}
	collection_entry={selectedEntry}
	collection_entries={selectedEntries}
	onselectentry={(entry: CollectionEntry) => (selectedEntry = entry)}
	onaddcopy={() => (selectedEntry = null)}
	onclose={closeSheet}
	onsave={handleSave}
	ondelete={handleDelete}
	error={sheetError}
/>

{#if toast}
	<div
		class="fixed bottom-[calc(var(--bottom-nav-space)+1.5rem)] left-1/2 z-50 -translate-x-1/2 rounded-lg px-4 py-2 text-sm font-medium"
		style="background: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-primary);"
		role="status"
		data-testid="toast"
	>
		{toast}
	</div>
{/if}

<style>
	/* Fixed maximum tracks keep one or two cards compact and centred on wide screens. */
	.series-grid {
		display: grid;
		grid-template-columns: minmax(0, 24rem);
		gap: 1.25rem;
		justify-content: center;
		max-width: 84rem;
		margin-inline: auto;
	}

	@media (min-width: 40rem) {
		.series-grid {
			grid-template-columns: repeat(auto-fit, minmax(16rem, 20rem));
		}
	}
</style>
