import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	fetchAllSeriesIssues,
	fetchIssue,
	fetchSeries,
	fetchSeriesIssues,
	findIssuePage
} from '#lib/api/series.js';
import {
	replaceOfflineSnapshot,
	resetOfflineDatabaseForTests,
	saveConfirmedProfile
} from '#lib/offline/database.js';
import {
	firstDragons,
	firstSkulls,
	secondDouble,
	secondSkulls,
	sinclairSnapshot
} from './fixtures/editions';
import { issue, profile, series, snapshot } from './fixtures/offline';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

describe('series API offline fallback', () => {
	beforeEach(async () => {
		fetchMock.mockReset();
		await resetOfflineDatabaseForTests();
		await saveConfirmedProfile(profile(1));
		await replaceOfflineSnapshot(snapshot(1));
		fetchMock.mockRejectedValue(new TypeError('Network unavailable'));
	});

	it('reads series, all series issues and individual issues from the snapshot', async () => {
		await expect(fetchSeries()).resolves.toEqual([series]);
		await expect(fetchAllSeriesIssues('maddrax')).resolves.toEqual([issue]);
		await expect(fetchIssue(issue.id)).resolves.toEqual(issue);
	});

	it('reads the issues of the requested edition page by page', async () => {
		await replaceOfflineSnapshot(sinclairSnapshot(1));

		await expect(fetchAllSeriesIssues('john-sinclair')).resolves.toEqual([
			firstSkulls,
			firstDragons
		]);
		await expect(fetchAllSeriesIssues('john-sinclair', '2')).resolves.toEqual([
			secondSkulls,
			secondDouble
		]);
		await expect(fetchSeriesIssues('john-sinclair', 1)).resolves.toEqual({
			data: [firstSkulls, firstDragons],
			page: 1,
			per_page: 50,
			total: 2
		});
		await expect(fetchSeriesIssues('john-sinclair', 2, 1, '2')).resolves.toEqual({
			data: [secondDouble],
			page: 2,
			per_page: 1,
			total: 2
		});
	});

	it('finds the page of an issue number in the snapshot', async () => {
		const sinclair = sinclairSnapshot(1);
		// 60 issues whose stored order differs from their numbers, then the double issue 101/102.
		const issues = Array.from({ length: 60 }, (_, index) => ({
			...firstSkulls,
			id: 1_000 + index,
			issue_number: 60 - index
		}));
		const double = { ...secondDouble, id: 2_000, edition: firstSkulls.edition };
		await replaceOfflineSnapshot({
			...sinclair,
			issues: [{ ...double, issue_number: 101, issue_number_end: 102 }, ...issues],
			collection_entries: []
		});

		for (const [number, page] of [
			[1, 1],
			[50, 1],
			[51, 2],
			[101, 2],
			[102, 2],
			[103, null],
			[0, null]
		] as const) {
			await expect(findIssuePage('john-sinclair', number), `${number}`).resolves.toBe(page);
		}
		await expect(findIssuePage('john-sinclair', 1, '2')).resolves.toBeNull();
	});

	it('returns an empty list when the requested series is not cached', async () => {
		await expect(fetchAllSeriesIssues('john-sinclair')).resolves.toEqual([]);
	});

	it('rethrows the network failure when an issue is not cached', async () => {
		await expect(fetchIssue(999)).rejects.toThrow('Network unavailable');
	});

	it('does not expose offline data without a confirmed profile', async () => {
		await resetOfflineDatabaseForTests();

		await expect(fetchSeries()).rejects.toThrow('Network unavailable');
		await expect(fetchAllSeriesIssues('maddrax')).rejects.toThrow('Network unavailable');
		await expect(fetchSeriesIssues('maddrax')).rejects.toThrow('Network unavailable');
		await expect(findIssuePage('maddrax', 1)).rejects.toThrow('Network unavailable');
		await expect(fetchIssue(issue.id)).rejects.toThrow('Network unavailable');
	});
});
