import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
	fetchCollection,
	fetchAllCollectionEntries,
	addToCollection,
	updateCollectionEntry,
	deleteCollectionEntry,
	fetchCollectionStats,
	fetchCollectionEntryByIssue,
	fetchCollectionEntriesByIssue
} from '../src/lib/api/collection';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function jsonResponse(data: unknown, status = 200) {
	return Response.json(data, { status });
}

const sampleEntry = {
	id: 1,
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 1,
	condition_grade: 'Z2',
	status: 'owned',
	notes: null,
	created_at: '2026-03-22T10:00:00Z',
	updated_at: '2026-03-22T10:00:00Z'
};

describe('Collection API', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('fetchCollection', () => {
		it('fetches collection with default (empty) params', async () => {
			const data = { data: [sampleEntry], page: 1, per_page: 20, total: 1 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			const result = await fetchCollection();

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection', {
				credentials: 'same-origin'
			});
			expect(result).toEqual(data);
		});

		it('appends series_slug and status as query params', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({ series_slug: 'maddrax', status: 'owned' });

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).toContain('series_slug=maddrax');
			expect(url).toContain('status=owned');
		});

		it('appends page and per_page as query params', async () => {
			const data = { data: [], page: 3, per_page: 50, total: 200 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({ page: 3, per_page: 50 });

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).toContain('page=3');
			expect(url).toContain('per_page=50');
		});

		it('appends sort, sort_dir and search query', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({ sort: 'title', sort_dir: 'desc', q: 'dark' });

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).toContain('sort=title');
			expect(url).toContain('sort_dir=desc');
			expect(url).toContain('q=dark');
		});

		it('appends separate issue metadata filters', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({
				issue_id: 123,
				issue_number: 42,
				condition: 'Z2',
				title: 'Dunkle Zukunft',
				author: 'Jo Zybell',
				sort: 'author'
			});

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).toContain('issue_number=42');
			expect(url).toContain('issue_id=123');
			expect(url).toContain('condition=Z2');
			expect(url).toContain('title=Dunkle+Zukunft');
			expect(url).toContain('author=Jo+Zybell');
			expect(url).toContain('sort=author');
		});

		it('passes an abort signal when provided', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));
			const controller = new AbortController();

			await fetchCollection({ title: 'Dunkle' }, controller.signal);

			expect(mockFetch).toHaveBeenCalledWith(
				'/api/v1/me/collection?title=Dunkle',
				expect.objectContaining({ signal: controller.signal })
			);
		});

		it('omits undefined and empty string params', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({ series_slug: undefined, status: '', page: 2 });

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).not.toContain('series_slug');
			expect(url).not.toContain('status');
			expect(url).toContain('page=2');
		});

		it('appends condition_min and condition_max params', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			await fetchCollection({ condition_min: 'Z1', condition_max: 'Z3' });

			const url = mockFetch.mock.calls[0][0] as string;
			expect(url).toContain('condition_min=Z1');
			expect(url).toContain('condition_max=Z3');
		});

		it('throws on server error', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Unauthorized' }, 401));

			await expect(fetchCollection()).rejects.toThrow('Unauthorized');
		});

		it('handles empty collection', async () => {
			const data = { data: [], page: 1, per_page: 20, total: 0 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			const result = await fetchCollection();
			expect(result.data).toEqual([]);
			expect(result.total).toBe(0);
		});
	});

	describe('addToCollection', () => {
		it('posts a new collection entry', async () => {
			mockFetch.mockResolvedValue(jsonResponse(sampleEntry, 201));

			const result = await addToCollection({
				issue_id: 42,
				condition_grade: 'Z2',
				status: 'owned'
			});

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ issue_id: 42, condition_grade: 'Z2', status: 'owned' })
			});
			expect(result).toEqual(sampleEntry);
		});

		it('sends optional fields when provided', async () => {
			mockFetch.mockResolvedValue(jsonResponse(sampleEntry, 201));

			await addToCollection({
				issue_id: 42,
				condition_grade: 'Z0',
				notes: 'First edition',
				copy_number: 2,
				edition_specified: false
			});

			const body = JSON.parse(mockFetch.mock.calls[0][1].body);
			expect(body.notes).toBe('First edition');
			expect(body.copy_number).toBe(2);
			expect(body.edition_specified).toBe(false);
		});

		it('throws on validation error', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Invalid condition_grade' }, 422));

			await expect(
				addToCollection({ issue_id: 42, condition_grade: 'invalid' as never })
			).rejects.toThrow('Invalid condition_grade');
		});

		it('allows a wanted entry without a condition grade', async () => {
			mockFetch.mockResolvedValue(
				jsonResponse({ ...sampleEntry, status: 'wanted', condition_grade: null }, 201)
			);

			await addToCollection({ issue_id: 42, status: 'wanted' });

			expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
				issue_id: 42,
				status: 'wanted'
			});
		});
	});

	describe('updateCollectionEntry', () => {
		it('patches an existing entry with partial data', async () => {
			const updated = { ...sampleEntry, condition_grade: 'Z0' };
			mockFetch.mockResolvedValue(jsonResponse(updated));

			const result = await updateCollectionEntry(1, { condition_grade: 'Z0' });

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection/1', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				credentials: 'same-origin',
				body: JSON.stringify({ condition_grade: 'Z0' })
			});
			expect(result.condition_grade).toBe('Z0');
		});

		it('updates status and notes together', async () => {
			const updated = { ...sampleEntry, status: 'wanted', notes: 'Looking for this' };
			mockFetch.mockResolvedValue(jsonResponse(updated));

			const result = await updateCollectionEntry(1, {
				status: 'wanted',
				notes: 'Looking for this'
			});

			const body = JSON.parse(mockFetch.mock.calls[0][1].body);
			expect(body.status).toBe('wanted');
			expect(body.notes).toBe('Looking for this');
			expect(result.status).toBe('wanted');
		});

		it('moves an entry to the issue of another edition', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ ...sampleEntry, issue_id: 43 }));

			await updateCollectionEntry(1, { issue_id: 43, edition_specified: true });

			expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
				issue_id: 43,
				edition_specified: true
			});
		});

		it('throws on not found', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Entry not found' }, 404));

			await expect(updateCollectionEntry(999, { status: 'owned' })).rejects.toThrow(
				'Entry not found'
			);
		});
	});

	describe('deleteCollectionEntry', () => {
		it('deletes an entry successfully', async () => {
			mockFetch.mockResolvedValue({ ok: true, status: 204, json: () => Promise.resolve({}) });

			await expect(deleteCollectionEntry(1)).resolves.toBeUndefined();

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection/1', {
				method: 'DELETE',
				credentials: 'same-origin'
			});
		});

		it('throws on not found', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Entry not found' }, 404));

			await expect(deleteCollectionEntry(999)).rejects.toThrow('Entry not found');
		});

		it('throws generic message on non-JSON error', async () => {
			mockFetch.mockResolvedValue({
				ok: false,
				status: 500,
				json: () => Promise.reject(new Error('not json'))
			});

			await expect(deleteCollectionEntry(1)).rejects.toThrow('An unexpected error occurred');
		});
	});

	describe('fetchCollectionStats', () => {
		it('fetches collection statistics', async () => {
			const stats = {
				total_issues: 620,
				total_owned: 150,
				total_duplicate: 5,
				total_wanted: 30,
				overall_progress_percent: 24.19,
				series_stats: [
					{
						series_id: 1,
						series_name: 'Maddrax',
						series_slug: 'maddrax',
						total_in_series: 620,
						owned_count: 150,
						duplicate_count: 5,
						wanted_count: 30,
						progress_percent: 24.19
					}
				]
			};
			mockFetch.mockResolvedValue(jsonResponse(stats));

			const result = await fetchCollectionStats();

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection/stats', {
				credentials: 'same-origin'
			});
			expect(result.total_owned).toBe(150);
			expect(result.series_stats).toHaveLength(1);
		});

		it('throws on server error', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Internal error' }, 500));

			await expect(fetchCollectionStats()).rejects.toThrow('Internal error');
		});

		it('supports unknown collection totals', async () => {
			const stats = {
				total_issues: null,
				total_owned: 0,
				total_duplicate: 0,
				total_wanted: 0,
				overall_progress_percent: null,
				series_stats: [
					{
						series_id: 1,
						series_name: 'Neue Serie',
						series_slug: 'neue-serie',
						total_in_series: null,
						owned_count: 0,
						duplicate_count: 0,
						wanted_count: 0,
						progress_percent: null
					}
				]
			};
			mockFetch.mockResolvedValue(jsonResponse(stats));

			const result = await fetchCollectionStats();

			expect(result.total_issues).toBeNull();
			expect(result.overall_progress_percent).toBeNull();
			expect(result.series_stats[0].total_in_series).toBeNull();
		});
	});

	describe('fetchCollectionEntryByIssue', () => {
		it('fetches a single entry by issue id', async () => {
			mockFetch.mockResolvedValue(jsonResponse(sampleEntry));

			const result = await fetchCollectionEntryByIssue(42);

			expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/collection/by-issue/42', {
				credentials: 'same-origin'
			});
			expect(result).toEqual(sampleEntry);
		});

		it('returns null when no entry exists', async () => {
			mockFetch.mockResolvedValue(jsonResponse(null));

			const result = await fetchCollectionEntryByIssue(999);

			expect(result).toBeNull();
		});

		it('throws on server error', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ error: 'Unauthorized' }, 401));

			await expect(fetchCollectionEntryByIssue(42)).rejects.toThrow('Unauthorized');
		});
	});

	describe('fetchCollectionEntriesByIssue', () => {
		it('fetches every page of copies through the persisted issue filter', async () => {
			const firstPage = Array.from({ length: 100 }, (_, index) => ({
				...sampleEntry,
				id: index + 1,
				copy_number: index + 1
			}));
			const secondPage = Array.from({ length: 55 }, (_, index) => ({
				...sampleEntry,
				id: index + 101,
				copy_number: index + 101
			}));
			mockFetch
				.mockResolvedValueOnce(
					jsonResponse({ data: firstPage, page: 1, per_page: 100, total: 155 })
				)
				.mockResolvedValueOnce(
					jsonResponse({ data: secondPage, page: 2, per_page: 100, total: 155 })
				);

			await expect(fetchCollectionEntriesByIssue(42)).resolves.toHaveLength(155);
			expect(mockFetch).toHaveBeenNthCalledWith(
				1,
				'/api/v1/me/collection?issue_id=42&any_edition=true&page=1&per_page=100',
				{ credentials: 'same-origin' }
			);
			expect(mockFetch).toHaveBeenNthCalledWith(
				2,
				'/api/v1/me/collection?issue_id=42&any_edition=true&page=2&per_page=100',
				{ credentials: 'same-origin' }
			);
		});
	});

	describe('fetchAllCollectionEntries', () => {
		it('requests no further page after it was aborted', async () => {
			const controller = new AbortController();
			mockFetch.mockImplementation(async () => {
				controller.abort();
				return jsonResponse({ data: [{ id: 1 }], page: 1, per_page: 100, total: 2 });
			});

			await expect(fetchAllCollectionEntries('maddrax', controller.signal)).rejects.toThrow(
				controller.signal.reason
			);

			expect(mockFetch).toHaveBeenCalledOnce();
		});

		it('fetches all pages until complete', async () => {
			const page1 = {
				data: Array.from({ length: 100 }, (_, i) => ({ ...sampleEntry, id: i + 1 })),
				page: 1,
				per_page: 100,
				total: 150
			};
			const page2 = {
				data: Array.from({ length: 50 }, (_, i) => ({ ...sampleEntry, id: i + 101 })),
				page: 2,
				per_page: 100,
				total: 150
			};
			mockFetch
				.mockResolvedValueOnce(jsonResponse(page1))
				.mockResolvedValueOnce(jsonResponse(page2));

			const result = await fetchAllCollectionEntries('maddrax');

			expect(result).toHaveLength(150);
			expect(mockFetch).toHaveBeenCalledTimes(2);
		});

		it('returns entries from single page', async () => {
			const data = { data: [sampleEntry], page: 1, per_page: 100, total: 1 };
			mockFetch.mockResolvedValue(jsonResponse(data));

			const result = await fetchAllCollectionEntries('maddrax');

			expect(result).toHaveLength(1);
			expect(mockFetch).toHaveBeenCalledTimes(1);
		});

		it('returns empty array for no entries', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ data: [], page: 1, per_page: 100, total: 0 }));

			const result = await fetchAllCollectionEntries('empty-series');

			expect(result).toHaveLength(0);
		});
	});

	describe('error handling', () => {
		it('handles non-JSON error response', async () => {
			mockFetch.mockResolvedValue({
				ok: false,
				status: 500,
				json: () => Promise.reject(new Error('not json'))
			});

			await expect(fetchCollection()).rejects.toThrow('An unexpected error occurred');
		});

		it('handles error response without error field', async () => {
			mockFetch.mockResolvedValue(jsonResponse({ message: 'something' }, 400));

			await expect(fetchCollection()).rejects.toThrow('An unexpected error occurred');
		});
	});
});
