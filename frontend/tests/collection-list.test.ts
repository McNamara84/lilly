import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createCollectionList,
	type CollectionList
} from '#lib/collection/collection-list.svelte.js';
import type {
	CollectionEntry,
	CollectionQueryParams,
	PaginatedCollection
} from '#lib/api/collection.js';
import { entry } from './fixtures/offline';

const fetchCollection = vi.hoisted(() => vi.fn());
vi.mock('#lib/api/collection.js', () => ({ fetchCollection }));

const MORE_ERROR = 'Weitere Einträge konnten nicht geladen werden.';

/** What the server holds. */
let stock: CollectionEntry[];
let list: CollectionList;

function ids(from: number, to: number): CollectionEntry[] {
	return Array.from({ length: to - from + 1 }, (_, index) => ({ ...entry, id: from + index }));
}

async function serve(params: CollectionQueryParams): Promise<PaginatedCollection> {
	const { page = 1, per_page = 50 } = params;
	return {
		data: stock.slice((page - 1) * per_page, page * per_page),
		page,
		per_page,
		total: stock.length
	};
}

const shownIds = () => list.entries.map(({ id }) => id);
const requestedPages = () => fetchCollection.mock.calls.map(([{ page }]) => page);

/** Holds the next request back until `release` is called. */
function holdNextRequest() {
	const gate = Promise.withResolvers<void>();
	fetchCollection.mockImplementationOnce(async (params: CollectionQueryParams) => {
		const answer = await serve(params);
		await gate.promise;
		return answer;
	});
	return { release: gate.resolve, fail: (reason: Error) => gate.reject(reason) };
}

describe('collection list', () => {
	beforeEach(() => {
		fetchCollection.mockReset().mockImplementation(serve);
		stock = ids(1, 250);
		list = createCollectionList();
	});

	it('reaches every entry of a large collection', async () => {
		stock = ids(1, 2529);
		await list.load({ status: 'missing', series_slug: 'john-sinclair' });
		expect(list.entries).toHaveLength(100);
		expect(fetchCollection.mock.calls[0][0]).toEqual({
			status: 'missing',
			series_slug: 'john-sinclair',
			page: 1,
			per_page: 100
		});

		while (list.hasMore) await list.loadMore();

		expect(shownIds()).toEqual(stock.map(({ id }) => id));
		expect(fetchCollection).toHaveBeenCalledTimes(26);
	});

	it('neither skips nor repeats entries when the collection changes between pages', async () => {
		await list.load({});
		stock = stock.slice(1); // Removed on another device.
		await list.loadMore();

		expect(shownIds()).toEqual(ids(2, 201).map(({ id }) => id));
		expect(list.total).toBe(249);
	});

	it('neither skips nor repeats entries when the collection changes during a refresh', async () => {
		await list.load({});
		await list.loadMore();
		fetchCollection.mockImplementationOnce(async (params: CollectionQueryParams) => {
			const answer = await serve(params);
			stock = stock.slice(1);
			return answer;
		});

		await list.refresh();

		expect(shownIds()).toEqual(ids(2, 201).map(({ id }) => id));
		expect(list.total).toBe(249);
	});

	it('keeps the rows when a refresh fails', async () => {
		await list.load({});
		await list.loadMore();
		fetchCollection.mockImplementationOnce(serve).mockRejectedValueOnce(new Error('Unavailable'));

		await list.refresh();

		expect(list.entries).toHaveLength(200);
		expect(list.error).toBe('Die Sammlung konnte nicht geladen werden. Bitte versuche es erneut.');
		expect(list.loading).toBe(false);
		await list.refresh();
		expect(list.error).toBeNull();
	});

	it('starts over when a row repeats although the total stays the same', async () => {
		await list.load({});
		// One entry was added and another one removed.
		stock = [{ ...entry, id: 999 }, ...ids(1, 249)];

		await list.loadMore();

		expect(shownIds()).toEqual([999, ...ids(1, 199).map(({ id }) => id)]);
		expect(requestedPages()).toEqual([1, 2, 1, 2]);
	});

	it('starts over when a row repeats during a refresh', async () => {
		await list.load({});
		await list.loadMore();
		const lastPage = holdNextRequest();
		const refreshed = list.refresh();
		stock = [{ ...entry, id: 999 }, ...ids(1, 249)];
		lastPage.release();
		await refreshed;

		expect(shownIds()).toEqual([999, ...ids(1, 199).map(({ id }) => id)]);
	});

	it('reloads the shown pages with the next one after a failed refresh', async () => {
		await list.load({});
		stock = ids(2, 250);
		list.replaceRow(list.entries[0], null);
		fetchCollection.mockRejectedValueOnce(new Error('Unavailable'));
		await list.refresh();
		expect(list.error).toBe('Die Sammlung konnte nicht geladen werden. Bitte versuche es erneut.');

		await list.loadMore();

		expect(shownIds()).toEqual(ids(2, 201).map(({ id }) => id));
		expect(list.error).toBeNull();
	});

	it('treats missing issues as different rows', async () => {
		stock = ids(1, 3).map((row) => ({ ...row, id: 0, issue_id: row.id, status: 'missing' }));

		await list.load({ status: 'missing' });

		expect(list.entries.map(({ issue_id }) => issue_id)).toEqual([1, 2, 3]);
	});

	it('never shows the skeleton during a refresh', async () => {
		await list.load({});
		await list.loadMore();
		const before = list.entries;
		stock = ids(1, 250).map((row) => ({ ...row, title: 'Changed' }));
		fetchCollection.mockImplementationOnce(serve);
		const lastPage = holdNextRequest();

		const refreshed = list.refresh();
		await vi.waitFor(() => expect(requestedPages()).toEqual([1, 2, 1, 2]));
		expect(list.loading).toBe(false);
		expect(list.entries).toBe(before);
		lastPage.release();
		await refreshed;

		expect(list.entries.every(({ title }) => title === 'Changed')).toBe(true);
		expect(list.entries).toHaveLength(200);
	});

	it.each(['loadMore', 'refresh'] as const)('a new query aborts a running %s', async (action) => {
		await list.load({});
		const late = holdNextRequest();
		const superseded = list[action]();
		const signal = fetchCollection.mock.lastCall?.[1] as AbortSignal;
		expect(signal.aborted).toBe(false);

		stock = ids(501, 502);
		await list.load({ title: 'New' });
		expect(signal.aborted).toBe(true);
		late.release();
		await superseded;

		expect(shownIds()).toEqual([501, 502]);
		expect(list.total).toBe(2);
		expect(list.loadingMore).toBe(false);
	});

	// An aborted request rejects, which is no error for the user.
	it.each(['loadMore', 'refresh'] as const)(
		'ignores the failure of an aborted %s',
		async (action) => {
			await list.load({});
			const late = holdNextRequest();
			const superseded = list[action]();

			stock = ids(501, 502);
			await list.load({ title: 'New' });
			late.fail(new DOMException('Aborted', 'AbortError'));
			await superseded;

			expect(shownIds()).toEqual([501, 502]);
			expect(list.error).toBeNull();
			expect(list.moreError).toBeNull();
		}
	);

	it('ignores the failure of a superseded request', async () => {
		const late = holdNextRequest();
		const superseded = list.load({ title: 'Old' });
		await list.load({ title: 'New' });
		late.fail(new Error('Too late'));
		await superseded;

		expect(list.error).toBeNull();
		expect(list.entries).toHaveLength(100);
	});

	it('ignores a second loadMore while one is running', async () => {
		await list.load({});
		fetchCollection.mockClear();

		await Promise.all([list.loadMore(), list.loadMore()]);

		expect(requestedPages()).toEqual([2]);
	});

	it('loads the page requested during a refresh together with it', async () => {
		await list.load({});
		const firstPage = holdNextRequest();
		const refreshed = list.refresh();

		const more = list.loadMore();
		expect(list.loadingMore).toBe(true);
		firstPage.release();
		await Promise.all([refreshed, more]);

		expect(list.entries).toHaveLength(200);
		expect(list.loadingMore).toBe(false);
	});

	it('does not lose a requested page when a refresh starts', async () => {
		await list.load({});
		const late = holdNextRequest();
		const more = list.loadMore();

		await list.refresh();
		late.release();
		await more;

		expect(shownIds()).toEqual(ids(1, 200).map(({ id }) => id));
		expect(list.loadingMore).toBe(false);
	});

	it('keeps the rows and offers a retry when loading more fails', async () => {
		await list.load({});
		fetchCollection.mockRejectedValueOnce(new Error('Unavailable'));

		await list.loadMore();
		expect(list.entries).toHaveLength(100);
		expect(list.moreError).toBe(MORE_ERROR);
		expect(list.loadingMore).toBe(false);
		expect(list.error).toBeNull();

		await list.loadMore();
		expect(requestedPages()).toEqual([1, 2, 2]);
		expect(list.entries).toHaveLength(200);
		expect(list.moreError).toBeNull();
	});

	it('stops at an empty page', async () => {
		await list.load({});
		fetchCollection.mockResolvedValueOnce({ data: [], page: 2, per_page: 100, total: 250 });

		await list.loadMore();

		expect(list.hasMore).toBe(false);
		expect(list.entries).toHaveLength(100);
	});

	it('shows no entries when the first page fails', async () => {
		await list.load({});
		fetchCollection.mockRejectedValueOnce('no error object');

		await list.load({ title: 'New' });

		expect(list.entries).toEqual([]);
		expect(list.total).toBe(0);
		expect(list.error).toBe('Die Sammlung konnte nicht geladen werden. Bitte versuche es erneut.');
		expect(list.loading).toBe(false);
		await list.refresh();
		expect(list.entries).toHaveLength(100);
	});

	it('starts loading again when a refresh is requested meanwhile', async () => {
		const late = holdNextRequest();
		const first = list.load({ title: 'Eis' });

		const refreshed = list.refresh();
		expect(list.loading).toBe(true);
		await refreshed;
		late.release();
		await first;

		expect(fetchCollection.mock.calls.map(([{ title }]) => title)).toEqual(['Eis', 'Eis']);
		expect(list.loading).toBe(false);
	});

	it('has nothing to refresh before the first query', async () => {
		await list.refresh();

		expect(fetchCollection).not.toHaveBeenCalled();
		expect(list.loading).toBe(true);
	});

	it('removes or replaces a single row', async () => {
		stock = ids(1, 3);
		await list.load({});

		list.replaceRow(stock[1], { ...stock[1], title: 'Saved' });
		expect(list.entries.map(({ title }) => title)).toEqual([entry.title, 'Saved', entry.title]);
		expect(list.total).toBe(3);

		list.replaceRow(stock[0], null);
		expect(shownIds()).toEqual([2, 3]);
		expect(list.total).toBe(2);

		list.replaceRow(stock[0], null); // No longer shown.
		expect(list.total).toBe(2);
	});

	it('dispose aborts the running request', async () => {
		const late = holdNextRequest();
		const loaded = list.load({});
		const signal = fetchCollection.mock.lastCall?.[1] as AbortSignal;

		list.dispose();
		late.release();
		await loaded;

		expect(signal.aborted).toBe(true);
		expect(list.entries).toEqual([]);
	});
});
