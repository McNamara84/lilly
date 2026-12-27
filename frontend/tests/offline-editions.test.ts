import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CollectionEntry } from '#lib/api/collection.js';
import type { Issue } from '#lib/api/series.js';
import { readLocalCollection } from '#lib/offline/collection.js';
import {
	getCachedProfile,
	getSnapshotTimestamp,
	listConflicts,
	listMutations,
	listStoredCollectionEntries,
	listStoredIssues,
	listStoredSeries,
	replaceOfflineSnapshot,
	resetOfflineDatabaseForTests,
	saveConfirmedProfile
} from '#lib/offline/database.js';
import {
	queueCollectionCreate,
	queueCollectionUpdate,
	reapplyConflictLocalVersion,
	synchronizeCollection
} from '#lib/offline/queue.js';
import type { CollectionSyncResponse } from '#lib/offline/types.js';
import {
	firstDragons,
	firstSkulls,
	secondDouble,
	secondSkulls,
	sinclairEntry,
	sinclairIssues,
	sinclairSnapshot,
	thirdMurderer,
	thirdSkulls
} from './fixtures/editions';
import { entry, issue, profile, series, snapshot } from './fixtures/offline';

const stored = async (id: number) =>
	(await listStoredCollectionEntries(1)).find((candidate) => candidate.id === id);

describe('editions in the offline queue', () => {
	const copy = sinclairEntry(1, firstSkulls, { copy_number: 3, notes: 'Aufkleber' });

	beforeEach(async () => {
		await resetOfflineDatabaseForTests();
		await replaceOfflineSnapshot(sinclairSnapshot(1, [copy]));
	});

	it('shows a new copy with the chosen edition and a new wish with any', async () => {
		const owned = await queueCollectionCreate(1, { issue_id: secondSkulls.id });
		const wish = await queueCollectionCreate(1, { issue_id: secondSkulls.id, status: 'wanted' });

		expect(owned.entry).toMatchObject({
			issue_id: secondSkulls.id,
			edition: secondSkulls.edition,
			edition_specified: true,
			issue_number: 12
		});
		// Like on the server, the main edition stands for all editions.
		expect(wish.entry).toMatchObject({
			issue_id: firstSkulls.id,
			edition: firstSkulls.edition,
			edition_specified: false,
			issue_number: 58
		});
		expect(wish.mutation).toMatchObject({ entry: { issue_id: secondSkulls.id } });
	});

	it('keeps an uncertain edition at the issue if no other has the same novels', async () => {
		const uncertain = (from: Issue) =>
			queueCollectionCreate(1, { issue_id: from.id, edition_specified: false });

		expect((await uncertain(thirdMurderer)).entry.issue_id).toBe(thirdMurderer.id);
		expect((await uncertain(secondDouble)).entry).toMatchObject({
			issue_id: secondDouble.id,
			issue_number: 13,
			issue_number_end: 14,
			edition_specified: false
		});
	});

	it('leaves nothing uncertain in a series with one edition', async () => {
		await replaceOfflineSnapshot(snapshot(1));

		const wish = await queueCollectionCreate(1, {
			issue_id: issue.id,
			status: 'wanted',
			edition_specified: false
		});

		expect(wish.entry.edition_specified).toBe(true);
	});

	it('changes the edition of a copy without touching its other details', async () => {
		const { entry: moved, mutation } = await queueCollectionUpdate(1, copy.id, {
			issue_id: thirdSkulls.id,
			edition_specified: true
		});

		expect(moved).toMatchObject({
			issue_id: thirdSkulls.id,
			edition: thirdSkulls.edition,
			issue_number: 7,
			cover_local_path: thirdSkulls.cover_local_path,
			cover_edition: '1. Auflage',
			// Only the server knows the next free number.
			copy_number: null,
			condition_grade: copy.condition_grade,
			notes: 'Aufkleber',
			sync_state: 'pending'
		});
		expect(mutation).toMatchObject({
			changes: { issue_id: thirdSkulls.id, edition_specified: true }
		});
		expect(await stored(copy.id)).toEqual(moved);
	});

	it('marks the edition as unknown and keeps the number of the same issue', async () => {
		const { entry: unknown } = await queueCollectionUpdate(1, copy.id, {
			edition_specified: false
		});

		expect(unknown).toMatchObject({
			issue_id: firstSkulls.id,
			edition_specified: false,
			copy_number: 3
		});

		// Another issue without a statement about the edition means exactly that issue.
		const { entry: known } = await queueCollectionUpdate(1, copy.id, {
			issue_id: secondSkulls.id
		});
		expect(known).toMatchObject({ issue_id: secondSkulls.id, edition_specified: true });
	});

	it('keeps the edition when other details change', async () => {
		const { entry: changed } = await queueCollectionUpdate(1, copy.id, { notes: 'Neu' });
		const { entry: repeated } = await queueCollectionUpdate(1, copy.id, {
			issue_id: firstSkulls.id
		});

		expect(changed).toMatchObject({ issue_id: firstSkulls.id, copy_number: 3, notes: 'Neu' });
		expect(repeated).toMatchObject({ issue_id: firstSkulls.id, copy_number: 3, notes: 'Neu' });
	});

	it('rejects an issue that the offline catalogue lacks', async () => {
		await expect(queueCollectionUpdate(1, copy.id, { issue_id: 999 })).rejects.toThrow(
			'Dieses Heft ist offline noch nicht verfügbar.'
		);
		expect(await listMutations(1)).toEqual([]);
	});

	it('sends the choice and takes over the entry of the server', async () => {
		await queueCollectionUpdate(1, copy.id, { issue_id: thirdSkulls.id, edition_specified: true });
		const fromServer = sinclairEntry(copy.id, thirdSkulls, { copy_number: 2, revision: 2 });

		await synchronizeCollection(1, async ([mutation]): Promise<CollectionSyncResponse> => {
			expect(mutation).toMatchObject({
				changes: { issue_id: thirdSkulls.id, edition_specified: true }
			});
			return {
				results: [
					{
						mutation_id: String(mutation.mutation_id),
						status: 'applied',
						entry: fromServer,
						error: null,
						code: null
					}
				]
			};
		});

		expect(await stored(copy.id)).toEqual({ ...fromServer, sync_state: 'synced' });
	});

	it('applies the choice again after a conflict', async () => {
		await queueCollectionUpdate(1, copy.id, { issue_id: thirdSkulls.id, edition_specified: true });
		await synchronizeCollection(1, async ([mutation]) => ({
			results: [
				{
					mutation_id: String(mutation.mutation_id),
					status: 'conflict',
					entry: { ...copy, notes: 'Anderes Gerät', revision: 5 },
					error: null,
					code: null
				}
			]
		}));
		const [conflict] = await listConflicts(1);

		await reapplyConflictLocalVersion(conflict);

		expect(await stored(copy.id)).toMatchObject({
			issue_id: thirdSkulls.id,
			copy_number: null,
			notes: 'Anderes Gerät'
		});
	});
});

describe('editions in the local collection', () => {
	const ids = async (params: Parameters<typeof readLocalCollection>[1]) =>
		(await readLocalCollection(1, params)).data.map((found) => found.id || found.issue_id);

	beforeEach(async () => {
		await resetOfflineDatabaseForTests();
	});

	async function store(...entries: CollectionEntry[]) {
		await replaceOfflineSnapshot(sinclairSnapshot(1, entries));
	}

	it('finds the entries of one issue or of all editions of its novels', async () => {
		await store(
			sinclairEntry(1, firstSkulls),
			sinclairEntry(2, thirdSkulls),
			sinclairEntry(3, secondDouble)
		);

		expect(await ids({ issue_id: firstSkulls.id })).toEqual([1]);
		expect(await ids({ issue_id: firstSkulls.id, any_edition: true })).toEqual([2, 1]);
		expect(await ids({ issue_id: firstDragons.id, any_edition: true })).toEqual([3]);
		expect(await ids({ issue_id: 999, any_edition: true })).toEqual([]);
	});

	it('limits entries to those that certainly belong to a chosen edition', async () => {
		const inEdition = (edition: string) => ids({ series_slug: 'john-sinclair', edition });
		await store(
			sinclairEntry(1, firstSkulls, { edition_specified: false }),
			sinclairEntry(2, firstDragons),
			sinclairEntry(3, secondDouble)
		);

		expect(await inEdition('1')).toEqual([2]);
		expect(await inEdition('2')).toEqual([3]);
		expect(await inEdition('9')).toEqual([]);
	});

	it('finds a double issue under both of its numbers', async () => {
		await store(sinclairEntry(1, secondDouble), sinclairEntry(2, secondSkulls));

		expect(await ids({ issue_number: 13 })).toEqual([1]);
		expect(await ids({ issue_number: 14 })).toEqual([1]);
		expect(await ids({ issue_number: 15 })).toEqual([]);
		expect(
			await ids({ status: 'missing', series_slug: 'john-sinclair', issue_number: 58 })
		).toEqual([]);
		expect(
			await ids({ status: 'missing', series_slug: 'john-sinclair', edition: '3', issue_number: 7 })
		).toEqual([thirdSkulls.id]);
	});

	it('misses issues of a chosen edition without a copy or wish of their own', async () => {
		const missing = (edition: string) =>
			readLocalCollection(1, { status: 'missing', series_slug: 'john-sinclair', edition });
		await store(
			sinclairEntry(1, firstSkulls),
			sinclairEntry(2, secondSkulls, { edition_specified: false }),
			sinclairEntry(3, firstDragons, { status: 'wanted', edition_specified: false })
		);

		// The double issue also contains the wanted novel, so buying it would fulfil the wish.
		expect((await missing('2')).data).toMatchObject([
			{
				issue_id: secondSkulls.id,
				edition: secondSkulls.edition,
				edition_specified: true,
				status: 'missing'
			}
		]);
		expect((await missing('1')).data).toEqual([]);
		expect((await missing('3')).data.map((found) => found.issue_id)).toEqual([
			thirdSkulls.id,
			thirdMurderer.id
		]);
	});

	it('misses only novels of the main edition that no edition covers', async () => {
		const missing = { status: 'missing', series_slug: 'john-sinclair' };
		await store();
		expect(await ids(missing)).toEqual([firstSkulls.id, firstDragons.id]);

		await store(sinclairEntry(1, thirdSkulls));
		expect(await ids(missing)).toEqual([firstDragons.id]);

		await store(sinclairEntry(1, thirdSkulls), sinclairEntry(2, secondDouble));
		expect(await ids(missing)).toEqual([]);
	});
});

describe('upgrade of the offline database', () => {
	/** The stores of version 1, whose entries still carry the free text. */
	function createFirstVersion(entries: (CollectionEntry & Record<string, unknown>)[]) {
		return new Promise<void>((done, fail) => {
			const request = indexedDB.open('lilly-offline', 1);
			request.onerror = () => fail(request.error);
			request.onupgradeneeded = () => {
				for (const [name, keyPath] of [
					['profiles', 'user_id'],
					['series', 'key'],
					['issues', 'key'],
					['collection_entries', 'key'],
					['mutations', 'mutation_id'],
					['conflicts', 'mutation_id'],
					['metadata', 'key']
				])
					request.result.createObjectStore(name, { keyPath }).createIndex('user_id', 'user_id');
			};
			request.onsuccess = () => {
				const database = request.result;
				const transaction = database.transaction(
					['series', 'issues', 'collection_entries', 'metadata'],
					'readwrite'
				);
				const put = (store: string, id: number, record: object) =>
					transaction.objectStore(store).put({ ...record, key: `1:${id}`, user_id: 1 });
				put('series', series.id, series);
				put('issues', issue.id, issue);
				for (const old of entries) put('collection_entries', old.id, old);
				transaction.objectStore('metadata').put({
					key: 'snapshot:1',
					user_id: 1,
					value: JSON.stringify({ generated_at: '2026-08-15T01:02:03Z' })
				});
				transaction.onabort = () => fail(transaction.error);
				transaction.oncomplete = () => {
					database.close();
					done();
				};
			};
		});
	}

	beforeEach(async () => {
		await resetOfflineDatabaseForTests();
	});

	it('drops outdated server data once and keeps local changes', async () => {
		const old = { ...entry, edition: undefined, edition_label: 'Variantcover' };
		await createFirstVersion([
			{ ...old, sync_state: 'synced' as const },
			{ ...old, id: 31, sync_state: 'pending' as const },
			{ ...old, id: 32, sync_state: 'conflict' as const }
		]);

		expect((await listStoredCollectionEntries(1)).map(({ id }) => id)).toEqual([31, 32]);
		expect(await listStoredSeries(1)).toEqual([]);
		expect(await listStoredIssues(1)).toEqual([]);
		expect(await getSnapshotTimestamp(1)).toBeNull();

		await saveConfirmedProfile(profile(1));
		await replaceOfflineSnapshot(sinclairSnapshot(1));
		expect(await getCachedProfile()).toEqual(profile(1));
		expect(await listStoredIssues(1)).toEqual(sinclairIssues);
	});
});
