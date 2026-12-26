/// <reference lib="webworker" />

import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { asset } from '$app/paths';
import { isCacheableNavigationPath, isPrivateCachePath } from '#lib/offline/cache-policy.js';

const worker = self as unknown as ServiceWorkerGlobalScope;
const APP_CACHE = `lilly-app-${version}`;
const COVER_CACHE = `lilly-covers-${version}`;
const ALLOWED_CACHES = new Set([APP_CACHE, COVER_CACHE]);
const clientVersions = new Map<string, string>();
const PRECACHE_ASSETS = [...new Set(assets.map(({ path }) => asset(path)))].filter(
	(path) => !path.startsWith('/api/') && !path.startsWith('/media/')
);
const BUILD_ASSETS = new Set(
	immutable.map(({ path }) => new URL(path, worker.location.href).pathname)
);

async function networkFirstNavigation(request: Request): Promise<Response> {
	const cache = await caches.open(APP_CACHE);
	try {
		const response = await fetch(request);
		if (response.ok) await cache.put(request, response.clone());
		return response;
	} catch (error) {
		const cached = await cache.match(request, { ignoreSearch: true });
		if (cached) return cached;
		const root = await cache.match('/');
		if (root) return root;
		throw error;
	}
}

// Routes that are not cached themselves (trades, messages, admin, ...) show a small static page
// offline instead of the browser's generic error page. It is deliberately not the app shell: the
// route chunks of these pages are not cached, so hydrating them offline would fail. Online, the
// request is passed through untouched.
async function offlinePageNavigation(request: Request): Promise<Response> {
	try {
		return await fetch(request);
	} catch (error) {
		const page = await (await caches.open(APP_CACHE)).match('/offline.html');
		if (page) return page;
		throw error;
	}
}

async function staleWhileRevalidate(request: Request): Promise<Response> {
	const cache = await caches.open(COVER_CACHE);
	const cached = await cache.match(request);
	const network = fetch(request).then(async (response) => {
		if (response.ok) await cache.put(request, response.clone());
		return response;
	});
	if (!cached) return network;

	// Revalidation runs in the background when a stale response is available.
	// Handle network failures here because respondWith() only observes the
	// cached response in that case.
	void network.catch(() => undefined);
	return cached;
}

async function cacheFirstAppAsset(request: Request): Promise<Response> {
	const cache = await caches.open(APP_CACHE);
	const cached = await cache.match(request);
	if (cached) return cached;
	// Existing tabs may still execute the preceding build after an update is activated.
	for (const name of await caches.keys()) {
		if (!name.startsWith('lilly-app-') || name === APP_CACHE) continue;
		const previous = await (await caches.open(name)).match(request);
		if (previous) return previous;
	}
	const response = await fetch(request);
	if (response.ok) await cache.put(request, response.clone());
	return response;
}

worker.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(APP_CACHE).then(async (cache) => {
			await cache.addAll([...new Set([...PRECACHE_ASSETS, ...BUILD_ASSETS])]);
			try {
				const root = await fetch('/');
				if (root.ok) await cache.put('/', root);
			} catch {
				// The immutable build assets are enough to finish installation.
			}
		})
	);
});

async function cleanObsoleteCaches(): Promise<void> {
	const clients = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
	if (clients.some((client) => clientVersions.get(client.id) !== version)) return;
	await Promise.all(
		(await caches.keys())
			.filter((key) => key.startsWith('lilly-') && !ALLOWED_CACHES.has(key))
			.map((key) => caches.delete(key))
	);
}

worker.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			await cleanObsoleteCaches();
			await worker.clients.claim();
		})()
	);
});

worker.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.origin !== worker.location.origin || isPrivateCachePath(url.pathname)) return;

	if (request.mode === 'navigate') {
		if (isCacheableNavigationPath(url.pathname)) {
			event.respondWith(networkFirstNavigation(request));
		} else if (!url.pathname.startsWith('/media/') && !url.pathname.startsWith('/_app/')) {
			event.respondWith(offlinePageNavigation(request));
		}
		return;
	}

	if (url.pathname.startsWith('/media/covers/')) {
		event.respondWith(staleWhileRevalidate(request));
		return;
	}

	if (
		BUILD_ASSETS.has(url.pathname) ||
		url.pathname.startsWith('/_app/immutable/') ||
		url.pathname.startsWith('/series-logos/')
	) {
		event.respondWith(cacheFirstAppAsset(request));
	}
});

worker.addEventListener('message', (event) => {
	if (event.data?.type === 'CLIENT_VERSION' && event.source && 'id' in event.source) {
		clientVersions.set(event.source.id, event.data.version);
		event.waitUntil(cleanObsoleteCaches());
	}
	if (event.data === 'SKIP_WAITING') void worker.skipWaiting();
	if (event.data?.type === 'PURGE_PRIVATE_DATA') {
		event.waitUntil(
			caches
				.keys()
				.then((keys) =>
					Promise.all(
						keys.filter((key) => key.startsWith('lilly-')).map((key) => caches.delete(key))
					)
				)
		);
	}
});
