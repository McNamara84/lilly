import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ version: 'test' }));
vi.mock('$app/manifest', () => ({
	immutable: [{ path: '_app/immutable/app.js' }],
	assets: ['manifest.webmanifest', 'api/private', 'media/private', 'manifest.webmanifest'].map(
		(path) => ({ path })
	)
}));
vi.mock('$app/paths', () => ({ asset: (path: string) => `/${path}` }));

type WorkerHandler = (event: unknown) => void;

function createCache() {
	const entries = new Map<string, Response>();
	const key = (request: Request | string) =>
		typeof request === 'string' ? request : new URL(request.url).toString();

	return {
		entries,
		addAll: vi.fn(async () => undefined),
		match: vi.fn(async (request: Request | string) => entries.get(key(request))?.clone()),
		put: vi.fn(async (request: Request | string, response: Response) => {
			entries.set(key(request), response);
		})
	};
}

describe('service worker', () => {
	let handlers: Map<string, WorkerHandler>;
	let appCache: ReturnType<typeof createCache>;
	let coverCache: ReturnType<typeof createCache>;
	let fetchMock: ReturnType<typeof vi.fn>;
	let worker: {
		location: { origin: string; href: string };
		registration: { installing: null; waiting: null };
		clients: { claim: ReturnType<typeof vi.fn>; matchAll: ReturnType<typeof vi.fn> };
		skipWaiting: ReturnType<typeof vi.fn>;
		addEventListener: ReturnType<typeof vi.fn>;
	};
	let cacheStorage: {
		open: ReturnType<typeof vi.fn>;
		keys: ReturnType<typeof vi.fn>;
		delete: ReturnType<typeof vi.fn>;
	};

	beforeEach(async () => {
		vi.resetModules();
		handlers = new Map();
		appCache = createCache();
		coverCache = createCache();
		fetchMock = vi.fn();
		worker = {
			location: { origin: 'https://lilly.test', href: 'https://lilly.test/service-worker.js' },
			registration: { installing: null, waiting: null },
			clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
			skipWaiting: vi.fn(async () => undefined),
			addEventListener: vi.fn((type: string, handler: WorkerHandler) => handlers.set(type, handler))
		};
		cacheStorage = {
			open: vi.fn(async (name: string) => (name === 'lilly-covers-test' ? coverCache : appCache)),
			keys: vi.fn(async () => ['lilly-app-old', 'lilly-covers-test', 'third-party']),
			delete: vi.fn(async () => true)
		};

		vi.stubGlobal('self', worker);
		vi.stubGlobal('caches', cacheStorage);
		vi.stubGlobal('fetch', fetchMock);
		await import('../src/service-worker/index');
	});

	function dispatchExtendable(type: 'install' | 'activate') {
		let completion: Promise<unknown> | undefined;
		handlers.get(type)?.({ waitUntil: (promise: Promise<unknown>) => (completion = promise) });
		return completion;
	}

	function dispatchFetch(request: Request) {
		let response: Promise<Response> | undefined;
		handlers.get('fetch')?.({
			request,
			respondWith: (promise: Promise<Response>) => (response = promise)
		});
		return response;
	}

	function navigate(address: string) {
		const request = new Request(`https://lilly.test${address}`);
		Object.defineProperty(request, 'mode', { value: 'navigate' });
		return dispatchFetch(request);
	}

	/** Answers the requests of the installation with a text that names the page. */
	function serveOnline() {
		fetchMock.mockImplementation(async (page: string) => new Response(`online ${page}`));
	}

	function dispatchMessage(data: unknown, source?: { id: string }) {
		let completion: Promise<unknown> | undefined;
		handlers.get('message')?.({
			data,
			source,
			waitUntil: (promise: Promise<unknown>) => (completion = promise)
		});
		return completion;
	}

	it('stores the public files and every offline page during the installation', async () => {
		serveOnline();
		await dispatchExtendable('install');

		expect(appCache.addAll).toHaveBeenCalledWith([
			'/manifest.webmanifest',
			'/_app/immutable/app.js'
		]);
		for (const page of ['/', '/login', '/collection', '/collection/add']) {
			// The cache of the browser may still hold the HTML of the previous version.
			expect(fetchMock).toHaveBeenCalledWith(page, { cache: 'reload' });
			expect(await appCache.entries.get(page)?.text(), page).toBe(`online ${page}`);
		}
		expect(appCache.put).toHaveBeenCalledTimes(4);
	});

	it.each([
		['fails', () => new Response('maintenance', { status: 503 })],
		[
			'redirects',
			() => Object.defineProperty(new Response('login'), 'redirected', { value: true })
		],
		[
			'does not answer',
			() => {
				throw new TypeError('offline');
			}
		]
	])('does not install without the offline page of an address that %s', async (_, answer) => {
		fetchMock.mockImplementation(async (page: string) =>
			page === '/collection/add' ? answer() : new Response('page')
		);
		await expect(dispatchExtendable('install')).rejects.toThrow();
	});

	it('removes only obsolete Lilly caches during activation', async () => {
		await dispatchExtendable('activate');

		expect(cacheStorage.delete).toHaveBeenCalledOnce();
		expect(cacheStorage.delete).toHaveBeenCalledWith('lilly-app-old');
		expect(worker.clients.claim).toHaveBeenCalledOnce();
	});

	it('retains old assets for unknown or previous clients and cleans up when every client is current', async () => {
		worker.clients.matchAll.mockResolvedValue([{ id: 'first' }, { id: 'second' }]);
		await dispatchExtendable('activate');
		expect(cacheStorage.delete).not.toHaveBeenCalled();
		await dispatchMessage({ type: 'CLIENT_VERSION', version: 'test' }, { id: 'first' });
		await dispatchMessage({ type: 'CLIENT_VERSION', version: 'old' }, { id: 'second' });
		expect(cacheStorage.delete).not.toHaveBeenCalled();
		await dispatchMessage({ type: 'CLIENT_VERSION', version: 'test' }, { id: 'second' });
		expect(cacheStorage.delete).toHaveBeenCalledWith('lilly-app-old');
	});

	it('serves an old hashed chunk from the previous cache while that tab stays open', async () => {
		const previous = createCache();
		const url = 'https://lilly.test/_app/immutable/old-route.js';
		previous.entries.set(url, new Response('previous route'));
		cacheStorage.open.mockImplementation(async (name: string) =>
			name === 'lilly-app-old' ? previous : appCache
		);
		expect(await (await dispatchFetch(new Request(url)))?.text()).toBe('previous route');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('opens every offline page directly without a connection', async () => {
		serveOnline();
		await dispatchExtendable('install');
		fetchMock.mockRejectedValue(new TypeError('offline'));

		for (const [address, page] of [
			['/', '/'],
			['/login', '/login'],
			['/collection', '/collection'],
			['/collection?status=wanted', '/collection'],
			['/collection/add?series=maddrax', '/collection/add']
		]) {
			const response = await navigate(address);
			expect(await response?.text(), address).toBe(`online ${page}`);
		}
	});

	it('leads to the page without a trailing slash, because its HTML has relative links', async () => {
		serveOnline();
		await dispatchExtendable('install');
		fetchMock.mockRejectedValue(new TypeError('offline'));

		const response = await navigate('/collection/add/?series=maddrax');
		expect(response?.status).toBe(302);
		expect(response?.headers.get('location')).toBe(
			'https://lilly.test/collection/add?series=maddrax'
		);
	});

	it('keeps the HTML of its own version when the server already delivers a newer one', async () => {
		serveOnline();
		await dispatchExtendable('install');
		appCache.put.mockClear();

		fetchMock.mockResolvedValueOnce(new Response('newer version'));
		expect(await (await navigate('/collection'))?.text()).toBe('newer version');
		expect(appCache.put).not.toHaveBeenCalled();

		fetchMock.mockRejectedValueOnce(new TypeError('offline'));
		expect(await (await navigate('/collection'))?.text()).toBe('online /collection');
	});

	it('falls back to the static offline page and then to the error of the browser', async () => {
		fetchMock.mockRejectedValue(new TypeError('offline'));
		appCache.entries.set('/', new Response('home'));
		appCache.entries.set('/offline.html', new Response('offline page'));
		expect(await (await navigate('/collection'))?.text()).toBe('offline page');

		appCache.entries.clear();
		await expect(navigate('/collection')).rejects.toThrow('offline');
	});

	it('shows the static offline page for uncached routes without changing online behaviour', async () => {
		const request = new Request('https://lilly.test/trades');
		Object.defineProperty(request, 'mode', { value: 'navigate' });

		fetchMock.mockResolvedValueOnce(new Response('live trades'));
		expect(await (await dispatchFetch(request))?.text()).toBe('live trades');
		expect(appCache.put).not.toHaveBeenCalled();

		appCache.entries.set('/offline.html', new Response('offline page'));
		appCache.entries.set('/', new Response('cached shell'));
		fetchMock.mockRejectedValueOnce(new TypeError('offline'));
		expect(await (await dispatchFetch(request))?.text()).toBe('offline page');

		appCache.entries.clear();
		fetchMock.mockRejectedValueOnce(new TypeError('offline'));
		await expect(dispatchFetch(request)).rejects.toThrow('offline');
	});

	it('does not answer navigations to private media or build assets with the offline page', () => {
		for (const path of ['/media/photos/1', '/_app/immutable/chunk.js']) {
			const request = new Request(`https://lilly.test${path}`);
			Object.defineProperty(request, 'mode', { value: 'navigate' });
			expect(dispatchFetch(request)).toBeUndefined();
		}
	});

	it('serves cover images stale-while-revalidate and app assets cache-first', async () => {
		const cover = new Request('https://lilly.test/media/covers/maddrax/1.webp');
		coverCache.entries.set(cover.url, new Response('old cover'));
		fetchMock.mockResolvedValueOnce(new Response('new cover'));
		expect(await (await dispatchFetch(cover))?.text()).toBe('old cover');
		await vi.waitFor(() => expect(coverCache.put).toHaveBeenCalled());

		const cachedAsset = new Request('https://lilly.test/_app/immutable/app.js');
		appCache.entries.set(cachedAsset.url, new Response('cached asset'));
		expect(await (await dispatchFetch(cachedAsset))?.text()).toBe('cached asset');

		const uncachedAsset = new Request('https://lilly.test/_app/immutable/chunk.js');
		fetchMock.mockResolvedValueOnce(new Response('new asset'));
		expect(await (await dispatchFetch(uncachedAsset))?.text()).toBe('new asset');
		expect(appCache.put).toHaveBeenCalledWith(uncachedAsset, expect.any(Response));
	});

	it('keeps a cached cover when background revalidation fails', async () => {
		const cover = new Request('https://lilly.test/media/covers/maddrax/2.webp');
		coverCache.entries.set(cover.url, new Response('cached cover'));
		fetchMock.mockRejectedValueOnce(new TypeError('offline'));

		expect(await (await dispatchFetch(cover))?.text()).toBe('cached cover');
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(cover));
	});

	it('does not intercept private, cross-origin, non-GET or unrelated requests', () => {
		expect(dispatchFetch(new Request('https://lilly.test/api/v1/me'))).toBeUndefined();
		expect(dispatchFetch(new Request('https://other.test/image.webp'))).toBeUndefined();
		expect(
			dispatchFetch(new Request('https://lilly.test/collection', { method: 'POST' }))
		).toBeUndefined();
		expect(dispatchFetch(new Request('https://lilly.test/favicon.ico'))).toBeUndefined();
	});

	it('activates a waiting worker on request', () => {
		handlers.get('message')?.({ data: 'IGNORE' });
		handlers.get('message')?.({ data: 'SKIP_WAITING' });
		expect(worker.skipWaiting).toHaveBeenCalledOnce();
	});

	it('purges all Lilly caches after account deactivation and stores the public files again', async () => {
		serveOnline();
		const steps: string[] = [];
		cacheStorage.delete.mockImplementation(async (name: string) => steps.push(`delete ${name}`));
		appCache.addAll.mockImplementation(async () => {
			steps.push('fill');
			return undefined;
		});
		await dispatchMessage({ type: 'PURGE_PRIVATE_DATA' });

		expect(steps).toEqual(['delete lilly-app-old', 'delete lilly-covers-test', 'fill']);
		expect(await appCache.entries.get('/collection')?.text()).toBe('online /collection');
	});

	it('finishes the purge even if the public files cannot be loaded', async () => {
		fetchMock.mockRejectedValue(new TypeError('offline'));
		await expect(dispatchMessage({ type: 'PURGE_PRIVATE_DATA' })).resolves.toBeUndefined();
		expect(cacheStorage.delete).toHaveBeenCalledTimes(2);
	});
});
