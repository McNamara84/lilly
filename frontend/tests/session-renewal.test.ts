import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchNotifications, markNotificationRead } from '#lib/api/notifications.js';
import { login, logout } from '#lib/api/auth.js';
import { fetchNovelComments, fetchNovelRating } from '#lib/api/novel-reviews.js';
import { reauthenticateWithPassword } from '#lib/api/account-erasure.js';
import { apiFetch, onSessionEnded } from '#lib/api/session.js';
import { changeOfflineSession } from '#lib/offline/session.js';

const REFRESH = '/api/v1/auth/refresh';
const fetchMock = vi.fn<typeof fetch>();
const ended = vi.fn();

const answer = (status: number, body: unknown = {}) =>
	new Response(status === 204 ? null : JSON.stringify(body), { status });
const expired = () => answer(401, { error: 'Missing authentication', code: 'SESSION_REQUIRED' });

/** A server whose session has expired until it is renewed. */
function serve(renewal: () => Response | Promise<Response>) {
	let valid = false;
	fetchMock.mockImplementation(async (path) => {
		if (path !== REFRESH) return valid ? answer(200, { data: [] }) : expired();
		const response = await renewal();
		valid = response.ok;
		return response;
	});
}

const requests = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path);

beforeEach(() => {
	localStorage.clear();
	changeOfflineSession(7, false);
	fetchMock.mockReset();
	ended.mockReset();
	onSessionEnded(ended);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('expired session', () => {
	it('is renewed once, and the same request is repeated', async () => {
		serve(() => answer(200));
		await markNotificationRead(3);
		const [first, second] = requests('/api/v1/me/notifications/3/read');
		expect(second).toEqual(first);
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(requests(REFRESH)[0][1]).toMatchObject({ method: 'POST', credentials: 'same-origin' });
		expect(ended).not.toHaveBeenCalled();
	});

	it('is renewed once for all requests of a page', async () => {
		serve(() => answer(200));
		await Promise.all([1, 2, 3].map((page) => fetchNotifications({ page })));
		expect(requests(REFRESH)).toHaveLength(1);
		expect(fetchMock).toHaveBeenCalledTimes(7);
	});

	it('is not renewed again for an answer that was still on its way', async () => {
		const late = Promise.withResolvers<Response>();
		fetchMock.mockImplementationOnce(() => late.promise);
		const pending = fetchNotifications({ page: 1 });
		fetchMock
			.mockImplementationOnce(async () => expired())
			.mockImplementation(async () => answer(200, { data: [] }));
		await fetchNotifications({ page: 2 });
		late.resolve(expired());
		await pending;
		expect(requests(REFRESH)).toHaveLength(1);
		expect(requests('/api/v1/me/notifications?page=1')).toHaveLength(2);
	});

	it('does not repeat a request that the server rejects again', async () => {
		fetchMock.mockImplementation(async (path) => (path === REFRESH ? answer(200) : expired()));
		await expect(fetchNotifications()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('is told apart from a wrong password', async () => {
		fetchMock.mockImplementation(async () => answer(401, { code: 'LOGIN_FAILED' }));
		await expect(login({ email: 'a@example.test', password: 'wrong' })).rejects.toThrow(
			'E-Mail-Adresse oder Passwort stimmt nicht.'
		);
		await expect(reauthenticateWithPassword('wrong')).rejects.toMatchObject({
			code: 'LOGIN_FAILED'
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('tolerates an unreadable answer', async () => {
		fetchMock.mockImplementation(async () => new Response('<html>', { status: 401 }));
		expect((await apiFetch('/api/v1/me/profile')).status).toBe(401);
		expect(fetchMock).toHaveBeenCalledOnce();
	});
});

describe('renewal that does not succeed', () => {
	it.each([401, 403])('ends the session when the server refuses with %i', async (status) => {
		serve(() => answer(status));
		await expect(fetchNotifications()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(ended).toHaveBeenCalledOnce();
	});

	it.each([429, 503])('keeps the session when the server fails with %i', async (status) => {
		serve(() => answer(status));
		await expect(fetchNotifications()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
		expect(ended).not.toHaveBeenCalled();

		serve(() => answer(200));
		await expect(fetchNotifications()).resolves.toEqual({ data: [] });
	});

	it('counts as a missing connection when the server is out of reach', async () => {
		serve(() => Promise.reject(new TypeError('Failed to fetch')));
		await expect(fetchNotifications()).rejects.toThrow(TypeError);
		expect(ended).not.toHaveBeenCalled();
	});
});

describe('renewal and other sessions', () => {
	it.each([
		['sign-out', () => changeOfflineSession(7, true)],
		['change of account', () => changeOfflineSession(8, false)]
	])('does not repeat a request after a %s', async (_name, change) => {
		serve(() => {
			change();
			return answer(200);
		});
		await expect(markNotificationRead(3)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
		expect(requests('/api/v1/me/notifications/3/read')).toHaveLength(1);
	});

	it('does not end a newer session', async () => {
		serve(() => {
			changeOfflineSession(7, false);
			return answer(401);
		});
		await expect(fetchNotifications()).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
		expect(ended).not.toHaveBeenCalled();
	});

	it('signs out only after a running renewal, which would set new cookies', async () => {
		const renewal = Promise.withResolvers<Response>();
		const queue: Promise<unknown>[] = [];
		const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => {
			const previous = queue.at(-1);
			const current = (async () => {
				await previous;
				return task();
			})();
			queue.push(current);
			return current;
		});
		vi.stubGlobal('navigator', { locks: { request } });
		serve(() => renewal.promise);
		const pending = fetchNotifications();
		await vi.waitFor(() => expect(requests(REFRESH)).toHaveLength(1));
		const signedOut = logout();
		await Promise.resolve();
		expect(requests('/api/v1/auth/logout')).toHaveLength(0);
		renewal.resolve(answer(200));
		await Promise.all([pending, signedOut]);
		expect(requests('/api/v1/auth/logout')).toHaveLength(1);
		expect(request.mock.calls.map(([name]) => name)).toEqual(['lilly-session', 'lilly-session']);
	});
});

describe('public answers with a personal part', () => {
	const rating = '/api/v1/novels/5/rating';

	it('are loaded with a valid session for members', async () => {
		serve(() => answer(200));
		await Promise.all([fetchNovelRating(5, true), fetchNovelComments(5, 1, 20, true)]);
		const paths = fetchMock.mock.calls.map(([path]) => path);
		expect(paths.filter((path) => path === '/api/v1/auth/me')).toHaveLength(2);
		expect(paths.indexOf(rating)).toBeGreaterThan(paths.indexOf(REFRESH));
		expect(paths.filter((path) => path === rating)).toHaveLength(1);
	});

	it('need no session for visitors', async () => {
		fetchMock.mockImplementation(async () => answer(200, {}));
		await fetchNovelRating(5, false);
		expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([rating]);
	});

	it.each([
		['the server fails', async () => answer(503)],
		['the connection breaks', () => Promise.reject(new TypeError('Failed to fetch'))]
	])('are loaded even if %s during the check of the session', async (_name, check) => {
		fetchMock.mockImplementation(async (path) => (path === rating ? answer(200) : check()));
		await expect(fetchNovelRating(5, true)).resolves.toEqual({});
	});
});

// Chromium keeps a request open until its answer is read, because the API forbids to store it.
describe('answers that nobody needs', () => {
	it.each([
		['renews the session', 200],
		['refuses to renew it', 401]
	])('are read when the server %s', async (_name, status) => {
		const renewal = answer(status);
		serve(() => renewal);
		await fetchNotifications({}).catch(() => undefined);
		expect(renewal.bodyUsed).toBe(true);
	});

	it('are read after the check of a valid session and after signing out', async () => {
		const [check, signOut] = [answer(200), answer(200)];
		fetchMock.mockResolvedValueOnce(check).mockResolvedValueOnce(answer(200));
		await fetchNovelRating(5, true);
		expect(check.bodyUsed).toBe(true);
		fetchMock.mockResolvedValueOnce(signOut);
		await logout();
		expect(signOut.bodyUsed).toBe(true);
	});

	it('do not matter when the connection breaks after the header', async () => {
		const broken = new ReadableStream({ start: (stream) => stream.error(new TypeError('broken')) });
		serve(() => new Response(broken, { status: 200 }));
		await expect(fetchNotifications({})).resolves.toEqual({ data: [] });
	});
});
