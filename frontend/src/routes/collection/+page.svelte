<script lang="ts">
	import { errorMessage } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick, untrack } from 'svelte';
	import {
		fetchCollectionEntriesByIssue,
		fetchCollectionStats,
		type SeriesStats,
		addToCollection,
		updateCollectionEntry,
		deleteCollectionEntry,
		type CollectionEntry,
		type CollectionEntryForm,
		type CollectionQueryParams
	} from '#lib/api/collection.js';
	import { fetchReadNovelIds, type NovelReadingStatus } from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import {
		collectionRowKey,
		createCollectionList
	} from '#lib/collection/collection-list.svelte.js';
	import CollectionFilterBar from '#lib/components/collection/CollectionFilterBar.svelte';
	import SeriesPicker from '#lib/components/member/SeriesPicker.svelte';
	import CoverGrid from '#lib/components/collection/CoverGrid.svelte';
	import IssueDetailSheet from '#lib/components/collection/IssueDetailSheet.svelte';
	import LoadMore from '#lib/components/collection/LoadMore.svelte';
	import { fetchIssue, fetchSeries, type Issue, type Series } from '#lib/api/series.js';
	import { findEdition } from '#lib/collection/editions.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { parseCollectionQuery, serializeCollectionQuery } from '#lib/utils/collection-query.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const offline = getOfflineStatus();

	const list = createCollectionList();
	let listStart = $state<HTMLElement>();
	let heading = $state<HTMLElement>();
	let grid = $state<CoverGrid>();
	let openError = $state<string | null>(null);
	let seriesOptions = $state.raw<Series[]>([]);
	let currentParams = $state<CollectionQueryParams>({});
	let seriesStats = $state.raw<SeriesStats[]>([]);
	let edits = $state(0);
	$effect(() => {
		if (!auth.user || !offline.online || offline.syncing) {
			seriesStats = [];
			return;
		}
		// Refresh the per-series totals when a copy has changed.
		const revision = offline.collectionRevision + edits;
		let current = true;
		void fetchCollectionStats()
			.then((result) => {
				if (current && revision === offline.collectionRevision + edits)
					seriesStats = result.series_stats;
			})
			.catch(() => {
				if (current) seriesStats = [];
			});
		return () => {
			current = false;
		};
	});
	const currentQuery = $derived(serializeCollectionQuery(currentParams).toString());
	/** Undefined without a chosen edition, null if it is not available. */
	const selectedEdition = $derived.by(() => {
		const { series_slug, edition } = currentParams;
		const series = seriesOptions.find((option) => option.slug === series_slug);
		return series && edition ? findEdition(series, edition) : undefined;
	});
	/** Closing the details brings a new URL object, but the same content must not load again. */
	const search = $derived(page.url.search);
	let seriesLoaded = false;
	let shownRevision = offline.collectionRevision;
	let readNovelIds = $state.raw<ReadonlySet<number> | null>(null);

	// Detail sheet state
	/** The row of the list that was opened. The sheet can also switch to another copy. */
	let openedRow: CollectionEntry | null = null;
	let openedIndex = 0;
	let selectedIssue = $state<Issue | null>(null);
	let selectedEntry = $state<CollectionEntry | null>(null);
	let selectedEntries = $state<CollectionEntry[]>([]);
	let selectedSeriesName = $state<string | null>(null);

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			requireSignIn();
		}
	});

	$effect(() => {
		if (auth.isAuthenticated) {
			if (!seriesLoaded) {
				seriesLoaded = true;
				loadSeries();
				loadReadNovels();
			}
			const searchParams = new URLSearchParams(search);
			const params = parseCollectionQuery(searchParams);
			const canonicalQuery = serializeCollectionQuery(params).toString();
			if (canonicalQuery !== searchParams.toString()) {
				void navigateToCollection(params, true);
			} else {
				untrack(() => showQuery(params));
			}
		}
	});

	// Leaves the detail sheet alone, because its fields would lose what the user has typed.
	$effect(() => {
		if (offline.collectionRevision === shownRevision) return;
		shownRevision = offline.collectionRevision;
		untrack(() => void list.refresh());
	});

	$effect(() => list.dispose);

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

	function showQuery(params: CollectionQueryParams) {
		const changed = serializeCollectionQuery(params).toString() !== currentQuery;
		currentParams = params;
		openError = null;
		void list.load(params);
		// Only scrolls when the start of the list lies above the visible area.
		if (changed) listStart?.scrollIntoView({ block: 'nearest' });
	}

	async function loadMore(requested: boolean) {
		const firstNewItem = list.entries.length;
		const focused = document.activeElement;
		await list.loadMore();
		if (list.entries.length <= firstNewItem) return;
		await tick();
		const { activeElement, body } = document;
		// The button disappears at the end, and the keyboard position with it.
		const lost = activeElement === body && focused !== body;
		// The user may have gone on in the meantime.
		if (lost || (requested && [focused, body].includes(activeElement))) {
			grid?.focusItem(firstNewItem);
		}
	}

	function handleFilterChange(params: CollectionQueryParams, replace?: boolean) {
		void navigateToCollection(params, replace);
	}

	function indexOf(row: CollectionEntry): number {
		const key = collectionRowKey(row);
		return list.entries.findIndex((entry) => collectionRowKey(entry) === key);
	}

	/** Focuses the entry, or its neighbour at the same position if it is gone. */
	function focusNear(row: CollectionEntry, index: number) {
		if (list.entries.length === 0) return heading?.focus();
		const current = indexOf(row);
		grid?.focusItem(current === -1 ? Math.min(index, list.entries.length - 1) : current);
	}

	async function handleSelect(entry: CollectionEntry) {
		openError = null;
		try {
			const [issue, issueEntries] = await Promise.all([
				fetchIssue(entry.issue_id),
				fetchCollectionEntriesByIssue(entry.issue_id)
			]);
			selectedIssue = issue;
			selectedSeriesName = entry.series_name;
			selectedEntries = issueEntries;
			selectedEntry = entry.id !== 0 ? entry : null;
			openedRow = entry;
			openedIndex = indexOf(entry);
		} catch (e) {
			openError = errorMessage(e, 'Die Heftdetails konnten nicht geladen werden.');
		}
	}

	async function closeSheet() {
		const row = openedRow;
		selectedIssue = null;
		selectedEntry = null;
		selectedEntries = [];
		await tick();
		if (row) focusNear(row, openedIndex);
	}

	/** An entry that no longer matches the filter disappears, and the focus with it. */
	async function refreshList() {
		edits++;
		const row = openedRow;
		const index = openedIndex;
		await list.refresh();
		await tick();
		if (row && document.activeElement === document.body) focusNear(row, index);
	}

	async function handleSave(data: CollectionEntryForm) {
		if (selectedEntry) {
			list.replaceRow(selectedEntry, await updateCollectionEntry(selectedEntry.id, data));
		} else if (selectedIssue) {
			await addToCollection({ issue_id: selectedIssue.id, ...data });
			if (openedRow?.status === 'missing') list.replaceRow(openedRow, null);
		}
		void refreshList();
	}

	async function handleDelete() {
		if (!selectedEntry || selectedEntry.id <= 0) return;
		await deleteCollectionEntry(selectedEntry.id);
		list.replaceRow(selectedEntry, null);
		void refreshList();
	}
</script>

<svelte:head>
	<title>Meine Sammlung – LILLY</title>
</svelte:head>

<div class="member-content collection">
	<div class="introduction">
		<div class="member-title">
			<h1
				bind:this={heading}
				tabindex="-1"
				class="mr-auto"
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
				class="btn variant-filled gap-2"
				data-testid="collection-fab"
			>
				<img src="/member/plus.svg" alt="" /> Hinzufügen
			</a>
		</div>

		{#if seriesOptions.length}
			<SeriesPicker series={seriesOptions} stats={seriesStats} filters={currentParams} />
		{/if}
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
					onclick={() => navigateToCollection({ ...currentParams, edition: undefined })}
				>
					Alle Auflagen anzeigen
				</button>
			</p>
		{:else if openError || list.error}
			<div
				class="glass-elevated p-4 rounded-lg mb-4"
				role="alert"
				style="border-color: var(--color-error);"
				data-testid="collection-error"
			>
				<p style="color: var(--color-error-foreground);">{openError ?? list.error}</p>
			</div>
		{/if}
	</div>

	<!-- The filter bar sticks to the header, so it cannot be the target itself. -->
	<div bind:this={listStart} class="scroll-mt-1"></div>
	<CollectionFilterBar
		series_options={seriesOptions}
		value={currentParams}
		onfilterchange={handleFilterChange}
	/>

	<div class="collection-results py-6">
		{#if selectedEdition}
			<p class="mb-4 text-sm" style="color: var(--text-secondary);" data-testid="edition-hint">
				{currentParams.status === 'missing'
					? `Hefte, die dir in der Ausgabe „${selectedEdition.name}“ fehlen. Exemplare anderer oder unbekannter Auflage zählen hier nicht.`
					: `Einträge der Ausgabe „${selectedEdition.name}“. Einträge für jede oder eine unbekannte Auflage findest du unter „Alle Auflagen“.`}
			</p>
		{/if}
		<CoverGrid
			bind:this={grid}
			items={list.entries}
			loading={list.loading}
			read_novel_ids={readNovelIds}
			onselect={handleSelect}
		/>

		{#if !list.loading && list.total > 0}
			<!-- Each query starts with its own automatic loads. -->
			{#key currentQuery}
				<LoadMore
					shown={list.entries.length}
					total={list.total}
					has_more={list.hasMore}
					loading={list.loadingMore}
					error={list.moreError}
					onload={loadMore}
				/>
			{/key}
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
/>
