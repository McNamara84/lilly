import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchListShares, fetchSharedList, updateListShare } from '#lib/api/list-shares.js';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

function jsonResponse(data: unknown, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(data)
	};
}

describe('list shares API', () => {
	beforeEach(() => vi.clearAllMocks());

	it('loads the settings of both lists', async () => {
		const share = { enabled: false, show_edition: false, show_condition: false, token: null };
		const shares = { wanted: share, trade: share };
		mockFetch.mockResolvedValue(jsonResponse(shares));

		await expect(fetchListShares()).resolves.toEqual(shares);
		expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/list-shares', {
			credentials: 'same-origin'
		});
	});

	it('updates one list', async () => {
		const settings = { enabled: true, show_edition: true, show_condition: false };
		mockFetch.mockResolvedValue(jsonResponse({ ...settings, token: 'secret' }));

		await expect(updateListShare('trade', settings)).resolves.toEqual({
			...settings,
			token: 'secret'
		});
		expect(mockFetch).toHaveBeenCalledWith('/api/v1/me/list-shares/trade', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			body: JSON.stringify(settings)
		});
	});

	it('loads a page of a shared list with an escaped token', async () => {
		mockFetch.mockResolvedValue(jsonResponse({ data: [] }));

		await expect(fetchSharedList('a/b', 2, 60)).resolves.toEqual({ data: [] });
		expect(mockFetch).toHaveBeenCalledWith('/api/v1/shared-lists/a%2Fb?page=2&per_page=60', {
			credentials: 'same-origin'
		});
	});

	it('returns null for links that are unknown or no longer shared', async () => {
		const response = new Response('{"error":"Resource not found"}', { status: 404 });
		mockFetch.mockResolvedValue(response);

		await expect(fetchSharedList('gone', 1, 60)).resolves.toBeNull();
		// Chromium would keep the request open.
		expect(response.bodyUsed).toBe(true);
	});

	it('reports the status, also of unreadable answers', async () => {
		mockFetch.mockResolvedValueOnce(jsonResponse({ error: 'Zu viele Anfragen' }, 429));
		await expect(fetchSharedList('token', 1, 60)).rejects.toMatchObject({ status: 429 });

		mockFetch.mockResolvedValueOnce({
			ok: false,
			status: 502,
			json: () => Promise.reject(new SyntaxError('not JSON'))
		});
		await expect(fetchListShares()).rejects.toMatchObject({ status: 502 });
	});
});
