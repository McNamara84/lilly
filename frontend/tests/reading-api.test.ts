import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import {
	fetchReadingProgress,
	fetchReadingStatus,
	fetchReadNovelIds,
	setReadingStatus
} from '../src/lib/api/reading';
import { applyReadingStatus, isIssueRead } from '../src/lib/collection/reading';
import { novelsOf, readingProgress, readingStatus } from './fixtures/reading';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function response(data: unknown, status = 200) {
	return { ok: status < 300, status, json: vi.fn().mockResolvedValue(data) };
}

describe('Reading API', () => {
	beforeEach(() => vi.clearAllMocks());

	it('loads read novels of all series or one series', async () => {
		mockFetch.mockResolvedValue(response({ read_novel_ids: [3, 5] }));

		await expect(fetchReadNovelIds()).resolves.toEqual(new Set([3, 5]));
		expect(mockFetch).toHaveBeenLastCalledWith('/api/v1/me/reading-status', {
			credentials: 'same-origin'
		});

		await fetchReadNovelIds('john sinclair');
		expect(mockFetch).toHaveBeenLastCalledWith(
			'/api/v1/me/reading-status?series_slug=john+sinclair',
			{ credentials: 'same-origin' }
		);
	});

	it('reads and changes the status of one novel', async () => {
		mockFetch.mockResolvedValue(response(readingStatus(42, 'read')));

		await expect(fetchReadingStatus(42)).resolves.toMatchObject({ status: 'read' });
		await expect(setReadingStatus(42, 'read')).resolves.toMatchObject({ novel_id: 42 });
		expect(mockFetch).toHaveBeenLastCalledWith('/api/v1/me/reading-status/42', {
			method: 'PUT',
			credentials: 'same-origin',
			headers: { 'Content-Type': 'application/json' },
			body: '{"status":"read"}'
		});
	});

	it('loads the progress of every series', async () => {
		mockFetch.mockResolvedValue(response({ series: [readingProgress()] }));

		await expect(fetchReadingProgress()).resolves.toEqual([readingProgress()]);
		expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/reading-progress', {
			credentials: 'same-origin'
		});
	});

	it('reports the status, also of unreadable answers', async () => {
		mockFetch.mockResolvedValueOnce(response({ error: 'Novel 7 not found' }, 404));
		await expect(fetchReadingStatus(7)).rejects.toMatchObject({ status: 404 });

		mockFetch.mockResolvedValueOnce({ ok: false, json: vi.fn().mockRejectedValue(new Error()) });
		await expect(fetchReadingProgress()).rejects.toBeInstanceOf(ApiError);
	});
});

describe('applyReadingStatus', () => {
	it('adds and removes a novel without changing the original set', () => {
		const original: ReadonlySet<number> = new Set([1]);

		expect(applyReadingStatus(original, readingStatus(2, 'read'))).toEqual(new Set([1, 2]));
		expect(applyReadingStatus(original, readingStatus(1, 'unread'))).toEqual(new Set());
		expect(original).toEqual(new Set([1]));
	});

	it('keeps an unavailable status unavailable', () => {
		expect(applyReadingStatus(null, readingStatus(1, 'read'))).toBeNull();
	});
});

describe('isIssueRead', () => {
	const novels = novelsOf(1, 'Eins', 'Zwei');

	it.each([
		[[101, 102], true],
		[[101], false],
		[[1, 2], false]
	])('requires every novel of the issue: %s', (read, expected) => {
		expect(isIssueRead({ novels }, new Set(read))).toBe(expected);
	});

	it('treats missing information as unread', () => {
		expect(isIssueRead({ novels }, null)).toBe(false);
		expect(isIssueRead({ novels: [] }, new Set([1]))).toBe(false);
		// Stored offline by an earlier version.
		expect(isIssueRead({}, new Set([1]))).toBe(false);
	});
});
