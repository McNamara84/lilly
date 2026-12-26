import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCollectors, fetchCommunityStatistics } from '../src/lib/api/community';
import { parseCollectorQuery, serializeCollectorQuery } from '../src/lib/community/collector-query';
import { initials } from '../src/lib/community/initials';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function jsonResponse(data: unknown, status = 200) {
	return { ok: status < 300, status, json: () => Promise.resolve(data) };
}

describe('community API', () => {
	beforeEach(() => vi.clearAllMocks());

	it('requests one page of collectors without an empty search', async () => {
		const page = { data: [], page: 2, per_page: 24, total: 0 };
		mockFetch.mockResolvedValue(jsonResponse(page));

		await expect(fetchCollectors({ q: '', sort: 'collection_size', page: 2 }, 24)).resolves.toEqual(
			page
		);
		expect(mockFetch).toHaveBeenLastCalledWith(
			'/api/v1/users?sort=collection_size&page=2&per_page=24'
		);
		await fetchCollectors({ q: 'Mira & Co', sort: 'display_name', page: 1 }, 24);
		expect(mockFetch).toHaveBeenLastCalledWith(
			'/api/v1/users?sort=display_name&page=1&per_page=24&q=Mira+%26+Co'
		);
	});

	it('reports server messages and falls back for unreadable answers', async () => {
		mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'Too many requests' }, 429));
		await expect(fetchCommunityStatistics()).rejects.toThrow('Too many requests');
		expect(mockFetch).toHaveBeenCalledWith('/api/v1/community/statistics');

		mockFetch.mockResolvedValueOnce({
			ok: false,
			status: 502,
			json: () => Promise.reject(new SyntaxError('no JSON'))
		});
		await expect(fetchCommunityStatistics()).rejects.toThrow('Ein Fehler ist aufgetreten.');
	});
});

describe('collector list address', () => {
	it.each([
		['', { q: '', sort: 'collection_size', page: 1 }, ''],
		['q=%20Mira%20&sort=display_name&page=3', { q: 'Mira', sort: 'display_name', page: 3 }, null],
		['sort=email&page=-1', { q: '', sort: 'collection_size', page: 1 }, ''],
		['page=1.5', { q: '', sort: 'collection_size', page: 1 }, ''],
		['page=99999999999', { q: '', sort: 'collection_size', page: 1 }, '']
	])('reads "%s"', (address, expected, canonical) => {
		const query = parseCollectorQuery(new URLSearchParams(address));
		expect(query).toEqual(expected);
		expect(serializeCollectorQuery(query)).toBe(canonical ?? 'q=Mira&sort=display_name&page=3');
	});

	it('shortens an overlong search by characters instead of UTF-16 units', () => {
		const { q } = parseCollectorQuery(new URLSearchParams({ q: '📚'.repeat(120) }));
		expect([...q]).toHaveLength(100);
	});
});

it.each([
	['Mira Muster Mann', 'MM'],
	[' sammler ', 'S'],
	['', '']
])('derives initials from "%s"', (name, expected) => {
	expect(initials(name)).toBe(expected);
});
