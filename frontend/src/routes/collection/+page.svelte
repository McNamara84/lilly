<script lang="ts">
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import {
		fetchCollection,
		fetchCollectionEntriesByIssue,
		addToCollection,
		updateCollectionEntry,
		deleteCollectionEntry,
		type CollectionEntry,
		type CollectionEntryForm,
		type CollectionQueryParams
	} from '#lib/api/collection.js';
	import { fetchReadNovelIds, type NovelReadingStatus } from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import CollectionFilterBar from '#lib/components/collection/CollectionFilterBar.svelte';
	import CoverGrid from '#lib/components/collection/CoverGrid.svelte';
	import IssueDetailSheet from '#lib/components/collection/IssueDetailSheet.svelte';
	import { fetchIssue, fetchSeries, type Issue, type Series } from '#lib/api/series.js';
	import { findEdition } from '#lib/collection/editions.js';
	import {
		normalizeCollectionQuery,
		parseCollectionQuery,
		serializeCollectionQuery
	} from '#lib/utils/collection-query.js';

	const auth = getAuthState();

	let entries = $state<CollectionEntry[]>([]);
	let total = $state(0);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let sheetError = $state<string | null>(null);
	let seriesOptions = $state.raw<Series[]>([]);
	let currentParams = $state<CollectionQueryParams>({});
	/** Undefined without a chosen edition, null if it is not available. */
	const selectedEdition = $derived.by(() => {
		const { series_slug, edition } = currentParams;
		const series = seriesOptions.find((option) => option.slug === series_slug);
		return series && edition ? findEdition(series, edition) : undefined;
	});
	let collectionRequest: AbortController | null = null;
	let seriesLoaded = false;
	let readNovelIds = $state.raw<ReadonlySet<number> | null>(null);

	// Detail sheet state
	let selectedIssue = $state<Issue | null>(null);
	let selectedEntry = $state<CollectionEntry | null>(null);
	let selectedEntries = $state<CollectionEntry[]>([]);
	let selectedSeriesName = $state<string | null>(null);

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			goto(resolve('login'));
		}
	});

	$effect(() => {
		if (auth.isAuthenticated) {
			if (!seriesLoaded) {
				seriesLoaded = true;
				loadSeries();
				loadReadNovels();
			}
			const currentUrl = page.url ?? new URL('http://localhost/collection');
			const params = parseCollectionQuery(currentUrl.searchParams);
			const canonicalQuery = serializeCollectionQuery(params).toString();
			if (canonicalQuery !== currentUrl.searchParams.toString()) {
				void navigateToCollection(params, true);
			} else {
				untrack(() => loadCollection(params));
			}
		}
	});

	$effect(() => {
		return () => collectionRequest?.abort();
	});

	async function loadSeries() {
		try {
			seriesOptions = await fetchSeries();
		} catch {
			// Non-critical; filter dropdown will be empty
		}
	}

	async function loadReadNovels() {
		try {
			readNovelIds = await fetchReadNovelIds();
		} catch {
			// The collection stays usable; the detail sheet explains the missing status.
		}
	}

	function handleReadingSaved(saved: NovelReadingStatus) {
		readNovelIds = applyReadingStatus(readNovelIds, saved);
	}

	function navigateToCollection(params: CollectionQueryParams, replace = false) {
		const query = serializeCollectionQuery(params).toString();

		const destination = query ? resolve(`collection?${query}`) : resolve('collection');

		return goto(destination, { replace, reset: false });
	}

	async function loadCollection(params: CollectionQueryParams) {
		collectionRequest?.abort();
		const request = new AbortController();
		collectionRequest = request;
		loading = true;
		error = null;
		currentParams = normalizeCollectionQuery(params);
		try {
			const result = await fetchCollection(currentParams, request.signal);
			if (collectionRequest !== request) return;
			entries = result.data;
			total = result.total;
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return;
			if (collectionRequest !== request) return;
			entries = [];
			total = 0;
			error = e instanceof Error ? e.message : 'Fehler beim Laden der Sammlung';
		} finally {
			if (collectionRequest === request) loading = false;
		}
	}

	function handleFilterChange(params: CollectionQueryParams, replace?: boolean) {
		void navigateToCollection(params, replace);
	}

	async function handleSelect(entry: CollectionEntry) {
		sheetError = null;
		try {
			const [issue, issueEntries] = await Promise.all([
				fetchIssue(entry.issue_id),
				fetchCollectionEntriesByIssue(entry.issue_id)
			]);
			selectedIssue = issue;
			selectedSeriesName = entry.series_name;
			selectedEntries = issueEntries;
			selectedEntry = entry.id > 0 ? entry : null;
		} catch (e) {
			sheetError = e instanceof Error ? e.message : 'Heftdetails konnten nicht geladen werden';
		}
	}

	function closeSheet() {
		selectedIssue = null;
		selectedEntry = null;
		selectedEntries = [];
		sheetError = null;
	}

	async function handleSave(data: CollectionEntryForm) {
		sheetError = null;
		try {
			if (selectedEntry && selectedEntry.id > 0) {
				await updateCollectionEntry(selectedEntry.id, data);
			} else if (selectedIssue) {
				await addToCollection({ issue_id: selectedIssue.id, ...data });
			}
			closeSheet();
			loadCollection(currentParams);
		} catch (e) {
			sheetError = e instanceof Error ? e.message : 'Fehler beim Speichern';
		}
	}

	async function handleDelete() {
		if (!selectedEntry || selectedEntry.id <= 0) return;
		sheetError = null;
		try {
			await deleteCollectionEntry(selectedEntry.id);
			closeSheet();
			loadCollection(currentParams);
		} catch (e) {
			sheetError = e instanceof Error ? e.message : 'Fehler beim Entfernen';
		}
	}
</script>

<svelte:head>
	<title>Meine Sammlung – LILLY</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)]">
	<div class="px-4 py-8 sm:px-6 lg:px-8">
		<div class="flex items-center justify-between mb-6">
			<h1
				class="text-2xl font-bold"
				style="color: var(--text-primary);"
				data-testid="collection-title"
			>
				Meine Sammlung
			</h1>
			<a
				href={resolve('collection/import')}
				class="rounded-lg px-3 py-2 text-sm underline"
				data-testid="collection-transfer-link"
			>
				Import / Export
			</a>
			<a
				href={resolve('collection/add')}
				class="rounded-lg px-4 py-2 text-sm font-semibold"
				style="background: var(--color-brand-500); color: #000;"
				data-testid="collection-fab"
			>
				+ Hinzufügen
			</a>
		</div>

		{#if selectedEdition === null}
			<p
				class="glass-elevated mb-4 rounded-lg p-4 text-sm"
				role="alert"
				data-testid="edition-unknown"
			>
				Diese Auflage ist nicht verfügbar.
				<button
					type="button"
					class="cursor-pointer underline"
					onclick={() => navigateToCollection({ ...currentParams, edition: undefined, page: 1 })}
				>
					Alle Auflagen anzeigen
				</button>
			</p>
		{:else if error}
			<div
				class="glass-elevated p-4 rounded-lg mb-4"
				role="alert"
				style="border-color: var(--color-error);"
				data-testid="collection-error"
			>
				<p style="color: var(--color-error-foreground);">{error}</p>
			</div>
		{/if}
	</div>

	<CollectionFilterBar
		series_options={seriesOptions}
		value={currentParams}
		onfilterchange={handleFilterChange}
	/>

	<div class="px-4 py-6 sm:px-6 lg:px-8">
		{#if selectedEdition}
			<p class="mb-4 text-sm" style="color: var(--text-secondary);" data-testid="edition-hint">
				{currentParams.status === 'missing'
					? `Hefte, die dir in der Ausgabe „${selectedEdition.name}“ fehlen. Exemplare anderer oder unbekannter Auflage zählen hier nicht.`
					: `Einträge der Ausgabe „${selectedEdition.name}“. Einträge für jede oder eine unbekannte Auflage findest du unter „Alle Auflagen“.`}
			</p>
		{/if}
		<CoverGrid items={entries} {loading} read_novel_ids={readNovelIds} onselect={handleSelect} />

		{#if !loading && total > 0}
			<p class="text-center text-xs mt-4" style="color: var(--text-tertiary);">
				{entries.length} von {total} Einträgen
			</p>
		{/if}
	</div>
</div>

<IssueDetailSheet
	issue={selectedIssue}
	series_name={selectedSeriesName}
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
