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
		type CollectionQueryParams,
		type PersistedCollectionStatus
	} from '#lib/api/collection.js';
	import type { ConditionGrade } from '#lib/collection/conditions.js';
	import { fetchReadIssueIds, type IssueReadingStatus } from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import { fetchSeries } from '#lib/api/series.js';
	import CollectionFilterBar from '#lib/components/collection/CollectionFilterBar.svelte';
	import CoverGrid from '#lib/components/collection/CoverGrid.svelte';
	import IssueDetailSheet from '#lib/components/collection/IssueDetailSheet.svelte';
	import { fetchIssue, type Issue } from '#lib/api/series.js';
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
	let seriesOptions = $state<{ slug: string; name: string }[]>([]);
	let currentParams = $state<CollectionQueryParams>({});
	let collectionRequest: AbortController | null = null;
	let seriesLoaded = false;
	let readIssueIds = $state.raw<ReadonlySet<number> | null>(null);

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
				loadReadIssues();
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
			const all = await fetchSeries();
			seriesOptions = all.map((s) => ({ slug: s.slug, name: s.name }));
		} catch {
			// Non-critical; filter dropdown will be empty
		}
	}

	async function loadReadIssues() {
		try {
			readIssueIds = await fetchReadIssueIds();
		} catch {
			// The collection stays usable; the detail sheet explains the missing status.
		}
	}

	function handleReadingSaved(saved: IssueReadingStatus) {
		readIssueIds = applyReadingStatus(readIssueIds, saved);
	}

	function navigateToCollection(params: CollectionQueryParams, replaceState = false) {
		const query = serializeCollectionQuery(params).toString();

		const destination = query ? resolve(`collection?${query}`) : resolve('collection');

		return goto(destination, { replace: replaceState, reset: false });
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
			error = e instanceof Error ? e.message : 'Fehler beim Laden der Sammlung';
		} finally {
			if (collectionRequest === request) loading = false;
		}
	}

	function handleFilterChange(params: CollectionQueryParams) {
		void navigateToCollection(params);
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

	async function handleSave(data: {
		issue_id: number;
		condition_grade?: ConditionGrade;
		status: PersistedCollectionStatus;
		notes: string;
		edition_label: string;
	}) {
		sheetError = null;
		try {
			if (selectedEntry && selectedEntry.id > 0) {
				await updateCollectionEntry(selectedEntry.id, {
					condition_grade: data.condition_grade,
					status: data.status,
					notes: data.notes,
					edition_label: data.edition_label
				});
			} else {
				await addToCollection({
					issue_id: data.issue_id,
					condition_grade: data.condition_grade,
					status: data.status,
					notes: data.notes,
					edition_label: data.edition_label
				});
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

		{#if error}
			<div
				class="glass-elevated p-4 rounded-lg mb-4"
				role="alert"
				style="border-color: var(--color-error);"
				data-testid="collection-error"
			>
				<p style="color: var(--color-error);">{error}</p>
			</div>
		{/if}
	</div>

	<CollectionFilterBar
		series_options={seriesOptions}
		value={currentParams}
		onfilterchange={handleFilterChange}
	/>

	<div class="px-4 py-6 sm:px-6 lg:px-8">
		<CoverGrid items={entries} {loading} read_issue_ids={readIssueIds} onselect={handleSelect} />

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
	read={selectedIssue ? (readIssueIds?.has(selectedIssue.id) ?? null) : null}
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
