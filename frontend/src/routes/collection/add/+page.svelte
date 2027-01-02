<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import {
		addToCollection,
		deleteCollectionEntry,
		fetchAllCollectionEntries,
		updateCollectionEntry,
		type CollectionEntry,
		type CollectionEntryForm
	} from '#lib/api/collection.js';
	import {
		fetchReadingProgress,
		fetchReadNovelIds,
		type NovelReadingStatus,
		type SeriesReadingProgress
	} from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import {
		fetchAllSeriesIssues,
		fetchSeries,
		type Issue,
		type Series,
		type SeriesEdition
	} from '#lib/api/series.js';
	import {
		editionParameter,
		entriesForNovels,
		findEdition,
		issueNumberLabel
	} from '#lib/collection/editions.js';
	import EditionSwitch from '#lib/components/collection/EditionSwitch.svelte';
	import IssueDetailSheet from '#lib/components/collection/IssueDetailSheet.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import { featureFor, seriesPreviews } from '#lib/components/public/featured.svelte.js';
	import AlphaScope from '#lib/components/public/AlphaScope.svelte';
	import SeriesCard from '#lib/components/collection/SeriesCard.svelte';
	import SeriesStatusGrid from '#lib/components/collection/SeriesStatusGrid.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { confirmedEntryId } from '#lib/offline/collection.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const offline = getOfflineStatus();

	let seriesList = $state.raw<Series[]>([]);
	let issues = $state<Issue[]>([]);
	let entries = $state<CollectionEntry[]>([]);
	let selectedIssue = $state<Issue | null>(null);
	let selectedEntry = $state<CollectionEntry | null>(null);
	let selectedEntries = $state<CollectionEntry[]>([]);
	let loading = $state(true);
	let gridLoading = $state(false);
	/** The latest request wins, whether it loads the whole grid or only the entries. */
	let gridRequest = new AbortController();
	let refreshingEntries = false;
	let shownRevision = offline.collectionRevision;
	let error = $state<string | null>(null);
	let toast = $state<string | null>(null);
	/** Nobody would hear the message while the sheet covers the page. */
	let nextToast: string | null = null;
	let toastTimeoutId: ReturnType<typeof setTimeout> | null = null;
	let detailTrigger: HTMLButtonElement | null = null;
	let seriesRequested = false;
	let readNovelIds = $state.raw<ReadonlySet<number> | null>(null);
	let readingProgress = $state.raw<SeriesReadingProgress[]>([]);

	// The address holds the selection, so that it survives a reload and going back.
	const seriesSlug = $derived(page.url.searchParams.get('series'));
	const editionKey = $derived(page.url.searchParams.get('edition'));
	const selectedSeries = $derived(seriesList.find((series) => series.slug === seriesSlug) ?? null);
	const previews = seriesPreviews(() => (selectedSeries ? [] : seriesList));

	/** Null without a series, or if the address names an unavailable edition. */
	const edition = $derived(selectedSeries && findEdition(selectedSeries, editionKey));
	const selectedProgress = $derived(progressOf(selectedSeries));

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			requireSignIn();
		} else if (auth.isAuthenticated && !seriesRequested) {
			seriesRequested = true;
			void loadSeries();
			void loadReadingProgress();
		}
	});

	$effect(() => {
		const series = selectedSeries;
		untrack(() => {
			if (series) void loadReadNovels(series);
		});
	});

	$effect(() => {
		const series = selectedSeries;
		const selectedEdition = edition;
		untrack(() => {
			closeSheet(false);
			void loadGrid(series, selectedEdition);
		});
	});

	// Leaves the detail sheet alone, because its fields would lose what the user has typed.
	$effect(() => {
		if (offline.collectionRevision === shownRevision) return;
		shownRevision = offline.collectionRevision;
		untrack(() => void refreshEntries());
	});

	$effect(() => {
		return () => {
			gridRequest.abort();
			if (toastTimeoutId !== null) clearTimeout(toastTimeoutId);
		};
	});

	async function loadSeries() {
		loading = true;
		error = null;
		try {
			seriesList = await fetchSeries();
		} catch (cause) {
			error = errorMessage(cause, 'Die Serien konnten nicht geladen werden.');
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

	function startGridRequest(): AbortSignal {
		gridRequest.abort();
		gridRequest = new AbortController();
		return gridRequest.signal;
	}

	async function loadGrid(series: Series | null, selectedEdition: SeriesEdition | null) {
		const signal = startGridRequest();
		refreshingEntries = false;
		issues = [];
		entries = [];
		gridLoading = false;
		if (!series || !selectedEdition) return;
		gridLoading = true;
		error = null;
		try {
			const [loadedIssues, loadedEntries] = await Promise.all([
				fetchAllSeriesIssues(series.slug, editionParameter(selectedEdition)),
				fetchAllCollectionEntries(series.slug, signal)
			]);
			if (signal.aborted) return;
			issues = loadedIssues;
			entries = loadedEntries;
		} catch (cause) {
			if (signal.aborted) return;
			error = errorMessage(cause, 'Die Hefte konnten nicht geladen werden.');
		} finally {
			if (!signal.aborted) gridLoading = false;
		}
	}

	/** Replaces the entries without hiding the grid. A failure keeps the ones that are shown. */
	async function refreshEntries() {
		if (!selectedSeries || !edition) return;
		if (gridLoading) return loadGrid(selectedSeries, edition);
		const signal = startGridRequest();
		refreshingEntries = true;
		const loaded = await fetchAllCollectionEntries(selectedSeries.slug, signal).catch(() => null);
		if (signal.aborted) return;
		refreshingEntries = false;
		if (loaded) entries = loaded;
	}

	function showChangedEntries(changed: CollectionEntry[]) {
		entries = changed;
		// An answer that is still on its way may not know the change yet.
		if (refreshingEntries) void refreshEntries();
	}

	function gridHref(series: string, key?: string): string {
		const query = new URLSearchParams({ series, ...(key ? { edition: key } : {}) });
		return resolve(`collection/add?${query}`);
	}

	function selectSeries(series: Series) {
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- gridHref resolves the address
		void goto(gridHref(series.slug));
	}

	function returnToSeriesList() {
		error = null;
		void goto(resolve('collection/add'));
	}

	function openDetails(issue: Issue, entry: CollectionEntry | null, trigger: HTMLButtonElement) {
		selectedIssue = issue;
		selectedEntries = entriesForNovels(entries, issue);
		selectedEntry = entry;
		detailTrigger = trigger;
	}

	function closeSheet(restoreFocus = true) {
		selectedIssue = null;
		selectedEntry = null;
		selectedEntries = [];
		if (nextToast) showToast(nextToast);
		nextToast = null;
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

	async function handleSave(data: CollectionEntryForm) {
		if (selectedEntry) {
			const updated = await updateCollectionEntry(selectedEntry.id, data);
			showChangedEntries(
				entries.map((entry) => (confirmedEntryId(entry.id) === updated.id ? updated : entry))
			);
			nextToast = `Heft #${issueNumberLabel(updated)} aktualisiert`;
		} else if (selectedIssue) {
			const created = await addToCollection({ issue_id: selectedIssue.id, ...data });
			showChangedEntries([...entries, created]);
			nextToast = `Heft #${issueNumberLabel(created)} hinzugefügt`;
		}
	}

	async function handleDelete() {
		if (!selectedEntry) return;
		const removed = selectedEntry;
		await deleteCollectionEntry(removed.id);
		showChangedEntries(entries.filter((entry) => entry.id !== removed.id));
		nextToast = `Heft #${issueNumberLabel(removed)} entfernt`;
	}
</script>

<svelte:head>
	<title>
		{['Serienraster', selectedSeries?.name, edition?.is_main === false && edition.name]
			.filter(Boolean)
			.join(', ')} – LILLY
	</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	{#if !selectedSeries}
		<div class="mx-auto max-w-3xl mb-3">
			<a href={resolve('collection')} class="member-link">← Zur Sammlung</a>
		</div>
	{/if}
	<div class={['mb-6 flex items-center gap-4', !selectedSeries && 'mx-auto max-w-3xl']}>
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
			{selectedSeries ? selectedSeries.name : 'Heft hinzufügen'}
		</h1>
	</div>

	{#if error}
		<div role="alert" class="glass-elevated mb-4 rounded-lg p-4" data-testid="error-message">
			<p style="color: var(--color-error-foreground);">{error}</p>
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
			{#if seriesSlug !== null}
				<p class="glass-elevated mb-6 rounded-lg p-4" role="alert" data-testid="series-unknown">
					Diese Serie ist nicht verfügbar. Wähle eine andere aus.
				</p>
			{/if}
			<p class="mb-6 mx-auto max-w-3xl">
				Wähle eine Serie, um ein Heft nach Nummer hinzuzufügen, oder öffne direkt deine Lücken.
			</p>
			<ul class="series-grid" data-testid="series-selector">
				{#each seriesList as series (series.id)}
					<li class="flex flex-col gap-3">
						<SeriesCard
							{series}
							first={previews[featureFor(series.name)?.name ?? series.name]?.first}
							progress={progressOf(series)}
							onselect={selectSeries}
						/>
						<a
							class="btn variant-filled gap-2"
							href={resolve(
								`collection?series_slug=${encodeURIComponent(series.slug)}&status=missing`
							)}
						>
							Lücken anzeigen <img src="/public/arrow-small.svg" alt="" />
						</a>
					</li>
				{/each}
			</ul>
			<div class="panel mx-auto max-w-3xl mt-8 text-base"><AlphaScope /></div>
		{/if}
	{:else}
		<EditionSwitch
			series={selectedSeries}
			selected={editionKey}
			href={(key) => gridHref(seriesSlug ?? '', key)}
		>
			{#if edition}
				Angezeigt werden die Hefte der {edition.name}{edition.identification
					? ` (${edition.identification})`
					: ''}.
			{/if}
		</EditionSwitch>
	{/if}

	{#if selectedSeries && gridLoading}
		<p data-testid="loading-indicator">Lade Hefte …</p>
	{:else if selectedSeries && edition && !error && issues.length === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			{edition.is_main
				? 'Keine Hefte in dieser Serie.'
				: `Für die Ausgabe „${edition.name}“ sind noch keine Hefte verfügbar.`}
		</p>
	{:else if selectedSeries && issues.length > 0}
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
