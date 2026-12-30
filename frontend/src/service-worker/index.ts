/// <reference lib="webworker" />

import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { asset } from '$app/paths';
import { isPrivateCachePath, OFFLINE_PAGES, offlinePage } from '#lib/offline/cache-policy.js';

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

/** The HTML of another version would ask for files that this cache does not have. */
function belongsToThisVersion(html: string): boolean {
	const files = html.match(/_app\/immutable\/[\w./-]+/g) ?? [];
	return files.every((path) => BUILD_ASSETS.has(`/${path}`));
}

/**
 * Stores the files of this version and then the HTML of its offline pages. The HTML is the same for
 * everyone because the server renders these pages without user data.
 */
async function precache(): Promise<void> {
	const cache = await caches.open(APP_CACHE);
	await cache.addAll([...new Set([...PRECACHE_ASSETS, ...BUILD_ASSETS])]);
	await Promise.all(
		OFFLINE_PAGES.map(async (page) => {
			const response = await fetch(page, { cache: 'reload' });
			if (!response.ok || response.redirected) {
				throw new Error(`Could not store ${page} for offline use: status ${response.status}`);
			}
			if (!belongsToThisVersion(await response.clone().text())) {
				throw new Error(`Could not store ${page} for offline use: it belongs to another version`);
			}
			await cache.put(page, response);
		})
	);
}

// The response from the network is not stored: after a deployment it belongs to a newer version,
// whose files this cache does not have.
async function networkFirstNavigation(
	request: Request,
	page: (typeof OFFLINE_PAGES)[number]
): Promise<Response> {
	try {
		return await fetch(request);
	} catch (error) {
		const url = new URL(request.url);
		// Like on the server. The HTML links its files relative to the address without the slash.
		if (url.pathname !== page) return Response.redirect(new URL(page + url.search, url).href);
		const cache = await caches.open(APP_CACHE);
		const cached = (await cache.match(page)) ?? (await cache.match('/offline.html'));
		if (cached) return cached;
		throw error;
	}
}

// The other pages (trades, messages, admin, ...) load their data from the server. Offline they show
// a small static page instead of the browser's generic error page. Online, the request is passed
// through untouched.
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

// If anything is missing, the installation fails: the browser keeps the previous version, which is
// complete, and tries again later.
worker.addEventListener('install', (event) => {
	event.waitUntil(precache());
});

/** Its cache must stay, and the server no longer has the files of this version. */
function hasNewerVersion(): boolean {
	return Boolean(worker.registration.installing || worker.registration.waiting);
}

let restoring: Promise<void> | undefined;

/** Older workers also deleted the cache of a version that was still waiting. */
async function restoreOfflinePages(): Promise<void> {
	const cache = await caches.open(APP_CACHE);
	// The pages are stored last, so the files are there as well.
	const stored = await Promise.all(OFFLINE_PAGES.map((page) => cache.match(page)));
	if (!stored.every(Boolean)) await precache();
}

async function cleanObsoleteCaches(): Promise<void> {
	if (hasNewerVersion()) return;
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
		const page = offlinePage(url.pathname);
		if (page) {
			event.respondWith(networkFirstNavigation(request, page));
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

async function purge(): Promise<void> {
	const names = (await caches.keys()).filter((name) => name.startsWith('lilly-'));
	await Promise.all(names.map((name) => caches.delete(name)));
	// The next user of this device also needs the offline pages.
	await precache().catch(() => undefined);
}

worker.addEventListener('message', (event) => {
	if (event.data?.type === 'CLIENT_VERSION' && event.source && 'id' in event.source) {
		clientVersions.set(event.source.id, event.data.version);
		event.waitUntil(cleanObsoleteCaches());
		if (event.data.version === version && !hasNewerVersion()) {
			// If it fails, the next message tries again.
			restoring ??= restoreOfflinePages()
				.catch(() => undefined)
				.finally(() => (restoring = undefined));
			event.waitUntil(restoring);
		}
	}
	if (event.data === 'SKIP_WAITING') void worker.skipWaiting();
	if (event.data?.type === 'PURGE_PRIVATE_DATA') {
		event.waitUntil(purge());
	}
});
