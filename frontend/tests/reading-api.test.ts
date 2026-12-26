import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	fetchReadingProgress,
	fetchReadingStatus,
	fetchReadIssueIds,
	setReadingStatus
} from '../src/lib/api/reading';
import { applyReadingStatus } from '../src/lib/collection/reading';
import { readingProgress, readingStatus } from './fixtures/reading';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function response(data: unknown, status = 200) {
	return { ok: status >= 200 && status < 300, json: vi.fn().mockResolvedValue(data) };
}

describe('Reading API', () => {
	beforeEach(() => vi.clearAllMocks());

	it('loads read issues of all series or one series', async () => {
		mockFetch.mockResolvedValue(response({ read_issue_ids: [3, 5] }));

		await expect(fetchReadIssueIds()).resolves.toEqual(new Set([3, 5]));
		expect(mockFetch).toHaveBeenLastCalledWith('/api/v1/me/reading-status', {
			credentials: 'same-origin'
		});

		await fetchReadIssueIds('john sinclair');
		expect(mockFetch).toHaveBeenLastCalledWith(
			'/api/v1/me/reading-status?series_slug=john+sinclair',
			{ credentials: 'same-origin' }
		);
	});

	it('reads and changes the status of one issue', async () => {
		mockFetch.mockResolvedValue(response(readingStatus(42, 'read')));

		await expect(fetchReadingStatus(42)).resolves.toMatchObject({ status: 'read' });
		await expect(setReadingStatus(42, 'read')).resolves.toMatchObject({ issue_id: 42 });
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

	it('reports server messages and falls back for unreadable errors', async () => {
		mockFetch.mockResolvedValueOnce(response({ error: 'Issue 7 not found' }, 404));
		await expect(fetchReadingStatus(7)).rejects.toThrow('Issue 7 not found');

		mockFetch.mockResolvedValueOnce({ ok: false, json: vi.fn().mockRejectedValue(new Error()) });
		await expect(fetchReadingProgress()).rejects.toThrow('Ein Fehler ist aufgetreten.');
	});
});

describe('applyReadingStatus', () => {
	it('adds and removes an issue without changing the original set', () => {
		const original: ReadonlySet<number> = new Set([1]);

		expect(applyReadingStatus(original, readingStatus(2, 'read'))).toEqual(new Set([1, 2]));
		expect(applyReadingStatus(original, readingStatus(1, 'unread'))).toEqual(new Set());
		expect(original).toEqual(new Set([1]));
	});

	it('keeps an unavailable status unavailable', () => {
		expect(applyReadingStatus(null, readingStatus(1, 'read'))).toBeNull();
	});
});
