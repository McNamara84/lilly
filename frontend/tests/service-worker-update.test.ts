import { beforeEach, describe, expect, it, vi } from 'vitest';

const PAGES = ['/', '/login', '/collection', '/collection/add'];
const file = (version: string) => `/_app/immutable/app-${version}.js`;

type Handler = (event: unknown) => void;

/** Two versions of the service worker that share the storage of one browser. */
describe('an update of the service worker', () => {
	let storage: Map<string, Map<string, Response>>;
	/** The version that the server delivers, or null without a connection. */
	let server: string | null;
	/** The versions whose files can be loaded, also from the cache of the browser. */
	let files: string[];
	let registration: { installing: object | null; waiting: object | null };
	const tab = { id: 'tab' };

	async function request(address: string): Promise<Response> {
		if (server === null) throw new TypeError('offline');
		const { pathname } = new URL(address, 'https://lilly.test');
		if (PAGES.includes(pathname))
			return new Response(`<script type="module" src="${file(server)}"></script>`);
		if (pathname.startsWith('/_app/') && !files.map(file).includes(pathname))
			return new Response('not found', { status: 404 });
		return new Response(`content of ${pathname}`);
	}

	const path = (request: Request | string) =>
		new URL(typeof request === 'string' ? request : request.url, 'https://lilly.test').pathname;

	function openCache(name: string) {
		const entries = storage.get(name) ?? new Map<string, Response>();
		storage.set(name, entries);
		return {
			async addAll(addresses: string[]) {
				const answers = await Promise.all(addresses.map((address) => request(address)));
				if (answers.some(({ ok }) => !ok)) throw new TypeError('Request failed');
				addresses.forEach((address, index) => entries.set(path(address), answers[index]));
			},
			match: async (request: Request | string) => entries.get(path(request))?.clone(),
			put: async (request: Request | string, response: Response) =>
				void entries.set(path(request), response)
		};
	}

	beforeEach(() => {
		storage = new Map();
		server = 'a';
		files = ['a'];
		registration = { installing: null, waiting: null };
		vi.stubGlobal('caches', {
			open: async (name: string) => openCache(name),
			keys: async () => [...storage.keys()],
			delete: async (name: string) => storage.delete(name)
		});
		vi.stubGlobal('fetch', vi.fn(request));
	});

	async function start(version: string) {
		const handlers = new Map<string, Handler>();
		vi.resetModules();
		vi.doMock('$app/env', () => ({ version }));
		vi.doMock('$app/paths', () => ({ asset: (path: string) => `/${path}` }));
		vi.doMock('$app/manifest', () => ({
			immutable: [{ path: file(version).slice(1) }],
			assets: [{ path: 'offline.html' }]
		}));
		vi.stubGlobal('self', {
			location: { origin: 'https://lilly.test', href: 'https://lilly.test/service-worker.js' },
			clients: { claim: async () => undefined, matchAll: async () => [tab] },
			skipWaiting: async () => undefined,
			registration,
			addEventListener: (type: string, handler: Handler) => handlers.set(type, handler)
		});
		await import('../src/service-worker/index');

		async function dispatch(type: string, details: object = {}) {
			const work: Promise<unknown>[] = [];
			handlers.get(type)!({
				...details,
				waitUntil: (promise: Promise<unknown>) => work.push(promise)
			});
			await Promise.all(work);
		}
		return {
			install: () => dispatch('install'),
			activate: () => dispatch('activate'),
			/** A page announces its version when it opens and whenever it gets the focus. */
			announce: (clientVersion: string) =>
				dispatch('message', {
					data: { type: 'CLIENT_VERSION', version: clientVersion },
					source: tab
				}),
			async open(page: string): Promise<string> {
				const navigation = new Request(`https://lilly.test${page}`);
				Object.defineProperty(navigation, 'mode', { value: 'navigate' });
				let answer: Promise<Response> | undefined;
				handlers.get('fetch')!({
					request: navigation,
					respondWith: (response: Promise<Response>) => (answer = response)
				});
				return (await answer!).text();
			}
		};
	}

	/** Version A runs, and version B has been installed and waits. */
	async function offerUpdate() {
		const a = await start('a');
		await a.install();
		await a.activate();
		await a.announce('a');
		server = 'b';
		files = ['b'];
		const b = await start('b');
		await b.install();
		registration.waiting = {};
		return { a, b };
	}

	async function expectOfflinePages(worker: Awaited<ReturnType<typeof start>>, version: string) {
		server = null;
		for (const page of PAGES) expect(await worker.open(page), page).toContain(file(version));
		expect([...storage.get(`lilly-app-${version}`)!.keys()]).toContain(file(version));
	}

	it('keeps the files of the waiting version while tabs of the old one are used', async () => {
		const { a, b } = await offerUpdate();
		await a.announce('a');
		await expectOfflinePages(a, 'a');

		registration.waiting = null;
		await b.activate();
		await expectOfflinePages(b, 'b');

		// Nobody uses the old version any more.
		await b.announce('b');
		expect([...storage.keys()]).toEqual(['lilly-app-b']);
	});

	it('keeps the files of a version that is just being installed', async () => {
		const { b } = await offerUpdate();
		Object.assign(registration, { installing: {}, waiting: null });
		storage.set('lilly-app-c', new Map());
		await b.activate();
		await b.announce('b');
		expect([...storage.keys()]).toContain('lilly-app-c');
	});

	it('loads its files again after an older worker has deleted them', async () => {
		const { b } = await offerUpdate();
		storage.delete('lilly-app-b');
		registration.waiting = null;
		await b.activate();

		// Without a connection it tries again with the next sign of a page.
		server = null;
		await b.announce('b');
		server = 'b';
		vi.mocked(fetch).mockClear();
		await Promise.all([b.announce('b'), b.announce('b')]);
		expect(vi.mocked(fetch).mock.calls.map(([page]) => page)).toEqual(PAGES);
		await expectOfflinePages(b, 'b');

		server = 'b';
		vi.mocked(fetch).mockClear();
		await b.announce('b');
		expect(fetch).not.toHaveBeenCalled();
	});

	it('never stores the pages of another version', async () => {
		const { b } = await offerUpdate();
		storage.delete('lilly-app-b');
		registration.waiting = null;
		await b.activate();

		server = 'c';
		files = ['b', 'c'];
		await b.announce('b');
		expect([...storage.get('lilly-app-b')!.keys()]).toEqual(['/offline.html', file('b')]);

		const c = await start('c');
		server = 'b';
		await expect(c.install()).rejects.toThrow('/');
	});
});
