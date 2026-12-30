import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	addToCollection,
	deleteCollectionEntry,
	fetchCollection,
	fetchOfflineSnapshot,
	refreshOfflineSnapshot,
	syncPendingCollectionChanges,
	updateCollectionEntry
} from '#lib/api/collection.js';
import {
	deleteStoredCollectionEntry,
	listConflicts,
	listMutations,
	listStoredCollectionEntries,
	mergeCollectionEntries,
	replaceOfflineSnapshot,
	resetOfflineDatabaseForTests,
	saveConfirmedProfile
} from '#lib/offline/database.js';
import { getOfflineStatus, refreshOfflineStatus } from '#lib/offline/status.svelte.js';
import { entry, profile, snapshot } from './fixtures/offline';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function jsonResponse(data: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(data)
	} as Response;
}

/** Applies all changes of a request like the server. */
async function applyChanges(_url: string, init: RequestInit): Promise<Response> {
	const { mutations } = JSON.parse(String(init.body)) as {
		mutations: { mutation_id: string; entry_id?: number; changes?: object }[];
	};
	return jsonResponse({
		results: mutations.map(({ mutation_id, entry_id = 99, changes }) => ({
			mutation_id,
			status: 'applied',
			entry: { ...entry, id: entry_id, ...changes },
			error: null,
			code: null
		}))
	});
}

describe('collection API offline integration', () => {
	beforeEach(async () => {
		mockFetch.mockReset();
		localStorage.clear();
		await resetOfflineDatabaseForTests();
		await saveConfirmedProfile(profile(1));
		await replaceOfflineSnapshot(snapshot(1));
	});

	it('falls back to the user-scoped collection only for a network failure', async () => {
		mockFetch.mockRejectedValue(new TypeError('Network unavailable'));

		const result = await fetchCollection({ series_slug: 'maddrax' });

		expect(result.data).toEqual([entry]);
		expect(result.total).toBe(1);
	});

	it('merges successful online collection reads into the local cache', async () => {
		const onlineEntry = { ...entry, id: 40, notes: 'online' };
		mockFetch.mockResolvedValue(
			jsonResponse({ data: [onlineEntry, { ...entry, id: -4 }], page: 1, per_page: 50, total: 2 })
		);

		await fetchCollection();

		await vi.waitFor(async () => {
			const stored = await listStoredCollectionEntries(1);
			expect(stored.some(({ id }) => id === 40)).toBe(true);
			expect(stored.some(({ id }) => id === -4)).toBe(false);
		});
	});

	it.each([
		new TypeError('Network unavailable'),
		new DOMException('Response timed out', 'TimeoutError')
	])('preserves a create after %s and retries the same mutation', async (failure) => {
		mockFetch.mockRejectedValueOnce(failure);
		const optimistic = await addToCollection({
			issue_id: 20,
			condition_grade: 'Z1',
			status: 'owned',
			notes: 'offline'
		});
		expect(optimistic.id).toBeLessThan(0);
		const [pending] = await listMutations(1);
		expect(pending.attempts).toBe(1);

		const serverEntry = { ...entry, id: 99, condition_grade: 'Z1' as const, revision: 1 };
		mockFetch.mockResolvedValueOnce(
			jsonResponse({
				results: [
					{
						mutation_id: pending.mutation_id,
						status: 'applied',
						entry: serverEntry,
						error: null,
						code: null
					}
				]
			})
		);
		await syncPendingCollectionChanges();

		expect(await listMutations(1)).toEqual([]);
		const stored = await listStoredCollectionEntries(1);
		expect(stored.some((item) => item.id === optimistic.id)).toBe(false);
		expect(stored.find((item) => item.id === 99)?.condition_grade).toBe('Z1');
		expect(mockFetch).toHaveBeenCalledTimes(2);
		expect(JSON.parse(String(mockFetch.mock.calls[1][1].body)).mutations[0].mutation_id).toBe(
			pending.mutation_id
		);
	});

	it('reports an incomplete response while retaining the optimistic create', async () => {
		mockFetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
		await expect(addToCollection({ issue_id: 20, status: 'wanted' })).rejects.toThrow('nicht alle');
		expect(await listMutations(1)).toHaveLength(1);
	});

	it('surfaces rejected and non-network create failures', async () => {
		mockFetch.mockImplementationOnce(async (_url, init: RequestInit) => {
			const [mutation] = JSON.parse(String(init.body)).mutations;
			return jsonResponse({
				results: [
					{
						mutation_id: mutation.mutation_id,
						status: 'rejected',
						entry: null,
						error: null,
						code: 'invalid'
					}
				]
			});
		});
		await expect(addToCollection({ issue_id: 20 })).rejects.toMatchObject({
			status: 400,
			code: 'invalid'
		});

		await replaceOfflineSnapshot(snapshot(1));
		mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'Sync ungültig' }, 400));
		await expect(addToCollection({ issue_id: 20 })).rejects.toMatchObject({ status: 400 });
	});

	const answerAll = (answer: object) =>
		mockFetch.mockImplementationOnce(async (_url, init: RequestInit) =>
			jsonResponse({
				results: (JSON.parse(String(init.body)).mutations as { mutation_id: string }[]).map(
					({ mutation_id }) => ({ mutation_id, entry: null, error: 'English', ...answer })
				)
			})
		);

	it.each([
		['a copy in an accepted trade', { code: 'entry_reserved_by_trade' }],
		[
			'a copy that was changed elsewhere',
			{
				code: 'collection_revision_conflict',
				entry: { ...entry, notes: 'anderes Gerät', revision: 5 }
			}
		]
	])('reports the refused change of %s', async (_name, answer) => {
		answerAll({ status: 'conflict', ...answer });
		await expect(updateCollectionEntry(entry.id, { notes: 'meine' })).rejects.toMatchObject({
			status: 409,
			code: answer.code
		});
		// The decision between both versions stays possible.
		expect(await listConflicts(1)).toHaveLength(1);
	});

	it('reports the refused copy that exists already', async () => {
		answerAll({ status: 'conflict', code: 'copy_already_exists' });
		await expect(addToCollection({ issue_id: 20 })).rejects.toMatchObject({
			status: 409,
			code: 'copy_already_exists'
		});
	});

	it('reports a change that is refused together with an earlier one', async () => {
		mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
		await updateCollectionEntry(entry.id, { notes: 'offline' });
		answerAll({ status: 'conflict', code: 'entry_reserved_by_trade' });

		await expect(updateCollectionEntry(entry.id, { notes: 'danach' })).rejects.toMatchObject({
			status: 409,
			code: 'entry_reserved_by_trade'
		});
	});

	// It is in the queue and will be sent, so a second attempt would add another copy.
	it.each([500, 502, 503, 429])('keeps a new copy when the server answers %i', async (status) => {
		mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'English' }, status));
		await expect(addToCollection({ issue_id: 20, status: 'owned' })).resolves.toMatchObject({
			sync_state: 'pending'
		});
		expect(await listMutations(1)).toHaveLength(1);

		mockFetch.mockImplementationOnce(applyChanges);
		await syncPendingCollectionChanges();
		expect(await listMutations(1)).toEqual([]);
	});

	// The server can know an issue that was released after the catalogue had been stored.
	it.each([
		['a new entry', () => addToCollection({ issue_id: 999, status: 'owned' })],
		[
			'a changed edition',
			async () => {
				await mergeCollectionEntries(1, [{ ...entry, sync_state: 'synced' }]);
				return updateCollectionEntry(entry.id, { issue_id: 999 });
			}
		]
	])('saves %s online if the stored catalogue lacks the issue', async (_name, save) => {
		const online = { ...entry, issue_id: 999, revision: 2 };
		mockFetch.mockResolvedValueOnce(jsonResponse(online));

		await expect(save()).resolves.toEqual(online);

		expect(mockFetch).toHaveBeenCalledOnce();
		expect(await listMutations(1)).toEqual([]);
		await vi.waitFor(async () =>
			expect(await listStoredCollectionEntries(1)).toEqual([
				expect.objectContaining({ id: entry.id, issue_id: 999 })
			])
		);

		mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
		await expect(addToCollection({ issue_id: 998 })).rejects.toThrow('offline noch nicht');
	});

	it('does not overtake unsent changes to change an edition', async () => {
		mockFetch.mockRejectedValue(new TypeError('Network unavailable'));
		await updateCollectionEntry(entry.id, { notes: 'offline' });
		mockFetch.mockClear();

		await expect(updateCollectionEntry(entry.id, { issue_id: 999 })).rejects.toThrow(
			'offline noch nicht'
		);
		expect(mockFetch).not.toHaveBeenCalled();
	});

	it('updates a non-cached entry online and stores the response', async () => {
		await deleteStoredCollectionEntry(1, entry.id);
		const online = { ...entry, condition_grade: 'Z0' as const, revision: 2 };
		mockFetch.mockResolvedValueOnce(jsonResponse(online));

		await expect(updateCollectionEntry(entry.id, { condition_grade: 'Z0' })).resolves.toEqual(
			online
		);
		await vi.waitFor(async () =>
			expect((await listStoredCollectionEntries(1))[0].condition_grade).toBe('Z0')
		);
	});

	// A detail sheet keeps the temporary ID while the entry behind it is sent.
	it('changes a confirmed entry through its temporary ID', async () => {
		mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
		const optimistic = await addToCollection({ issue_id: 20, status: 'owned' });
		mockFetch.mockImplementation(async (_url, init: RequestInit) => {
			const [mutation] = JSON.parse(String(init.body)).mutations;
			return jsonResponse({
				results: [
					{
						mutation_id: mutation.mutation_id,
						status: 'applied',
						entry: { ...entry, id: 99, notes: mutation.changes?.notes ?? null },
						error: null,
						code: null
					}
				]
			});
		});
		await syncPendingCollectionChanges();
		mockFetch.mockClear();

		await expect(updateCollectionEntry(optimistic.id, { notes: 'Neu' })).resolves.toMatchObject({
			id: 99,
			notes: 'Neu'
		});

		expect(mockFetch).toHaveBeenCalledOnce();
		const [url, sync] = mockFetch.mock.calls[0];
		expect(url).toBe('/api/v1/me/collection/sync');
		expect(JSON.parse(String(sync.body)).mutations).toEqual([
			expect.objectContaining({ operation: 'update', entry_id: 99, changes: { notes: 'Neu' } })
		]);
	});

	it('announces only confirmed changes that no caller knows yet', async () => {
		const status = getOfflineStatus();
		const follow = () => void refreshOfflineStatus();
		window.addEventListener('lilly:offline-change', follow);
		const settled = () => vi.waitFor(() => expect(status.pendingCount).toBe(0));
		// The queue is counted while the request is running.
		mockFetch.mockImplementation(async (url, init) => {
			await vi.waitFor(() => expect(status.pendingCount).toBeGreaterThan(0));
			return applyChanges(url, init);
		});
		try {
			await refreshOfflineStatus();
			const before = status.collectionRevision;

			await addToCollection({ issue_id: 20 });
			await settled();
			await updateCollectionEntry(entry.id, { notes: 'online' });
			await settled();
			expect(status.collectionRevision).toBe(before);

			mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
			await updateCollectionEntry(entry.id, { notes: 'offline' });
			await vi.waitFor(() => expect(status.pendingCount).toBe(1));
			await addToCollection({ issue_id: 20 });
			await settled();
			expect(status.collectionRevision).toBe(before + 1);
		} finally {
			window.removeEventListener('lilly:offline-change', follow);
		}
	});

	it('forgets a deleted entry while another change is waiting', async () => {
		const other = { ...entry, id: 41 };
		await mergeCollectionEntries(1, [other]);
		mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
		await updateCollectionEntry(entry.id, { notes: 'offline' });
		mockFetch.mockResolvedValueOnce(jsonResponse(null, 204));

		await deleteCollectionEntry(other.id);

		mockFetch.mockResolvedValueOnce(
			jsonResponse({ data: [entry], page: 1, per_page: 100, total: 1 })
		);
		const { data, total } = await fetchCollection();
		expect(data.map(({ id }) => id)).toEqual([entry.id]);
		expect(total).toBe(1);
	});

	it('returns the synchronized or optimistic result for cached updates', async () => {
		const serverEntry = { ...entry, notes: 'vom Server', revision: 2 };
		mockFetch.mockImplementationOnce(async (_url, init: RequestInit) => {
			const [mutation] = JSON.parse(String(init.body)).mutations;
			return jsonResponse({
				results: [
					{
						mutation_id: mutation.mutation_id,
						status: 'applied',
						entry: serverEntry,
						error: null,
						code: null
					}
				]
			});
		});
		await expect(updateCollectionEntry(entry.id, { notes: 'lokal' })).resolves.toEqual(serverEntry);

		await replaceOfflineSnapshot(snapshot(1));
		mockFetch.mockResolvedValueOnce(jsonResponse({ results: [] }));
		await expect(updateCollectionEntry(entry.id, { notes: 'optimistisch' })).rejects.toThrow(
			'nicht alle'
		);
		expect(await listMutations(1)).toHaveLength(1);
	});

	it('keeps cached updates on network failure and surfaces rejected updates', async () => {
		mockFetch.mockRejectedValueOnce(new TypeError('Network unavailable'));
		await expect(updateCollectionEntry(entry.id, { notes: 'offline' })).resolves.toMatchObject({
			notes: 'offline',
			sync_state: 'pending'
		});

		await resetOfflineDatabaseForTests();
		await saveConfirmedProfile(profile(1));
		await replaceOfflineSnapshot(snapshot(1));
		mockFetch.mockImplementationOnce(async (_url, init: RequestInit) => {
			const [mutation] = JSON.parse(String(init.body)).mutations;
			return jsonResponse({
				results: [
					{
						mutation_id: mutation.mutation_id,
						status: 'rejected',
						entry: null,
						error: null,
						code: 'invalid'
					}
				]
			});
		});
		await expect(updateCollectionEntry(entry.id, { notes: 'invalid' })).rejects.toMatchObject({
			status: 400,
			code: 'invalid'
		});
	});

	it('downloads and atomically refreshes the offline snapshot', async () => {
		const replacement = snapshot(1, [{ ...entry, id: 88 }]);
		mockFetch.mockResolvedValueOnce(jsonResponse(replacement));
		await expect(fetchOfflineSnapshot()).resolves.toEqual(replacement);
		expect(mockFetch).toHaveBeenLastCalledWith('/api/v1/me/collection/offline-snapshot', {
			credentials: 'same-origin'
		});

		mockFetch.mockResolvedValueOnce(jsonResponse(replacement));
		// The time of the last comparison is part of the data, so the status must read it again.
		const announced = vi.fn(async () => (await listStoredCollectionEntries(1))[0].id);
		window.addEventListener('lilly:offline-change', announced);
		await refreshOfflineSnapshot();
		window.removeEventListener('lilly:offline-change', announced);
		expect(announced).toHaveBeenCalledOnce();
		expect(await announced.mock.results[0].value).toBe(88);
	});
	it('keeps optimistic content visible when a successful list refresh arrives before sync', async () => {
		const { queueCollectionUpdate } = await import('#lib/offline/queue.js');
		await queueCollectionUpdate(1, entry.id, { notes: 'unsent' });
		mockFetch.mockResolvedValue(jsonResponse({ data: [entry], page: 1, per_page: 50, total: 1 }));
		expect((await fetchCollection()).data[0].notes).toBe('unsent');
	});

	it('also rejects a session change while an online response is being cached', async () => {
		const database = await import('#lib/offline/database.js');
		const { changeOfflineSession } = await import('#lib/offline/session.js');
		const merge = vi.spyOn(database, 'mergeCollectionEntries').mockImplementationOnce(async () => {
			changeOfflineSession(1, true);
			changeOfflineSession(2, false);
		});
		mockFetch.mockResolvedValue(jsonResponse({ data: [entry], total: 1, page: 1, per_page: 50 }));
		try {
			await expect(fetchCollection()).rejects.toThrow('Sitzung');
		} finally {
			merge.mockRestore();
		}
	});

	it.each(['list', 'snapshot', 'sync'] as const)(
		'discards a late %s response across logout and another login',
		async (kind) => {
			const { changeOfflineSession } = await import('#lib/offline/session.js');
			const { sendCollectionSync } = await import('#lib/api/collection.js');
			changeOfflineSession(1, false);
			let complete!: (value: Response) => void;
			mockFetch.mockReturnValueOnce(
				new Promise((resolve) => {
					complete = resolve;
				})
			);
			const pending =
				kind === 'list'
					? fetchCollection()
					: kind === 'snapshot'
						? refreshOfflineSnapshot()
						: sendCollectionSync([]);
			const observed = pending.then(
				() => 'resolved',
				() => 'rejected'
			);
			const announced = vi.fn();
			window.addEventListener('lilly:offline-change', announced);
			changeOfflineSession(1, true);
			changeOfflineSession(2, false);
			await saveConfirmedProfile(profile(2));
			complete(
				jsonResponse(
					kind === 'list'
						? { data: [entry], page: 1, per_page: 50, total: 1 }
						: kind === 'snapshot'
							? snapshot(1)
							: { results: [] }
				)
			);
			expect(await observed).toBe(kind === 'snapshot' ? 'resolved' : 'rejected');
			window.removeEventListener('lilly:offline-change', announced);
			expect(announced).not.toHaveBeenCalled();
			expect(await listStoredCollectionEntries(2)).toEqual([]);
			expect(await listStoredCollectionEntries(1)).toEqual([]);
		}
	);
});
