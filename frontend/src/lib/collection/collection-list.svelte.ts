import {
	fetchCollection,
	type CollectionEntry,
	type CollectionQueryParams
} from '#lib/api/collection.js';
import { errorMessage } from '#lib/errors/index.js';

/** The most entries that the server returns at once. */
export const COLLECTION_PAGE_SIZE = 100;
/** A collection that keeps changing must not keep a refresh from finishing. */
const MAX_RESTARTS = 2;

export type CollectionListQuery = Omit<CollectionQueryParams, 'page' | 'per_page'>;

export interface CollectionList {
	readonly entries: CollectionEntry[];
	readonly total: number;
	/** The first page of a new query is loading. */
	readonly loading: boolean;
	readonly loadingMore: boolean;
	readonly hasMore: boolean;
	readonly error: string | null;
	readonly moreError: string | null;
	load(query: CollectionListQuery): Promise<void>;
	loadMore(): Promise<void>;
	/** Reloads all loaded pages and replaces the rows at once. */
	refresh(): Promise<void>;
	/** Shows a saved change before the refresh confirms it. Null removes the row. */
	replaceRow(row: CollectionEntry, next: CollectionEntry | null): void;
	dispose(): void;
}

/** Missing issues have no entry and therefore no ID of their own. */
export function collectionRowKey(entry: CollectionEntry): number | string {
	return entry.id || `missing-${entry.issue_id}`;
}

/** Entries can move to another page between two requests. Each row may only appear once. */
function uniqueRows(rows: CollectionEntry[]): CollectionEntry[] {
	return [...new Map(rows.map((row) => [collectionRowKey(row), row])).values()];
}

/** A repeated row has moved to a later page, so another one could be missing. */
function hasRepeatedRow(rows: CollectionEntry[], next: CollectionEntry[]): boolean {
	return uniqueRows([...rows, ...next]).length < rows.length + next.length;
}

/** The entries of one query, loaded page by page. */
export function createCollectionList(): CollectionList {
	let entries = $state.raw<CollectionEntry[]>([]);
	let total = $state(0);
	let loadedPages = $state(0);
	let endReached = $state(false);
	let loading = $state(true);
	let loadingMore = $state(false);
	let error = $state<string | null>(null);
	let moreError = $state<string | null>(null);

	let query: CollectionListQuery | null = null;
	/** A running refresh also loads a page that was requested in the meantime. */
	let requestedPages = 0;
	/** The entries have changed, and no refresh has succeeded since then. */
	let outdated = false;
	let running: AbortController | null = null;
	let settled: Promise<void> = Promise.resolve();

	const hasMore = () => !loading && !endReached && loadedPages * COLLECTION_PAGE_SIZE < total;

	/** Only one task runs at a time. A new one aborts the previous one, which then changes nothing. */
	function run(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
		running?.abort();
		const controller = new AbortController();
		running = controller;
		settled = task(controller.signal).finally(() => {
			if (running === controller) running = null;
		});
		return settled;
	}

	function fetchPage(page: number, signal: AbortSignal) {
		return fetchCollection({ ...query, page, per_page: COLLECTION_PAGE_SIZE }, signal);
	}

	function show(rows: CollectionEntry[], newTotal: number, pages: number, isEnd: boolean) {
		entries = uniqueRows(rows);
		total = newTotal;
		loadedPages = requestedPages = pages;
		endReached = isEnd;
		loading = loadingMore = outdated = false;
		error = moreError = null;
	}

	function messageOf(reason: unknown): string {
		return errorMessage(reason, 'Die Sammlung konnte nicht geladen werden.');
	}

	async function loadFirstPage(signal: AbortSignal) {
		try {
			const { data, total: newTotal } = await fetchPage(1, signal);
			if (!signal.aborted) show(data, newTotal, 1, data.length === 0);
		} catch (reason) {
			if (signal.aborted) return;
			show([], 0, 0, false);
			error = messageOf(reason);
		}
	}

	async function reloadPages(signal: AbortSignal) {
		outdated = true;
		try {
			let rows: CollectionEntry[] = [];
			let expectedTotal: number | null = null;
			let restarts = 0;
			for (let page = 1; ; page++) {
				const result = await fetchPage(page, signal);
				if (signal.aborted) return;
				const moved = result.total !== expectedTotal || hasRepeatedRow(rows, result.data);
				if (page > 1 && moved && restarts < MAX_RESTARTS) {
					// One of the entries could be missing between two pages.
					restarts++;
					rows = [];
					page = 0;
					continue;
				}
				expectedTotal = result.total;
				rows.push(...result.data);
				const isEnd = result.data.length === 0;
				if (isEnd || page >= requestedPages || page * COLLECTION_PAGE_SIZE >= result.total) {
					show(rows, result.total, page, isEnd);
					return;
				}
			}
		} catch (reason) {
			if (signal.aborted) return;
			error = messageOf(reason);
			failLoadingMore();
		}
	}

	async function appendPage(signal: AbortSignal) {
		if (outdated) return reloadPages(signal);
		const page = requestedPages;
		try {
			const result = await fetchPage(page, signal);
			if (signal.aborted) return;
			if (result.total === total && !hasRepeatedRow(entries, result.data)) {
				show([...entries, ...result.data], total, page, result.data.length === 0);
			} else {
				await reloadPages(signal);
			}
		} catch {
			if (!signal.aborted) failLoadingMore();
		}
	}

	function failLoadingMore() {
		if (loadingMore) moreError = 'Weitere Einträge konnten nicht geladen werden.';
		loadingMore = false;
		requestedPages = loadedPages;
	}

	function load(nextQuery: CollectionListQuery): Promise<void> {
		query = nextQuery;
		requestedPages = 1;
		loading = true;
		loadingMore = false;
		error = moreError = null;
		return run(loadFirstPage);
	}

	return {
		get entries() {
			return entries;
		},
		get total() {
			return total;
		},
		get loading() {
			return loading;
		},
		get loadingMore() {
			return loadingMore;
		},
		get hasMore() {
			return hasMore();
		},
		get error() {
			return error;
		},
		get moreError() {
			return moreError;
		},
		load,
		loadMore() {
			if (loadingMore || !hasMore()) return settled;
			requestedPages = loadedPages + 1;
			loadingMore = true;
			moreError = null;
			return running ? settled : run(appendPage);
		},
		refresh() {
			if (!query) return settled;
			return loading ? load(query) : run(reloadPages);
		},
		replaceRow(row, next) {
			const key = collectionRowKey(row);
			if (!entries.some((entry) => collectionRowKey(entry) === key)) return;
			if (next) {
				entries = uniqueRows(
					entries.map((entry) => (collectionRowKey(entry) === key ? next : entry))
				);
			} else {
				entries = entries.filter((entry) => collectionRowKey(entry) !== key);
				total--;
			}
		},
		dispose() {
			running?.abort();
		}
	};
}
