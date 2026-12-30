import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const syncPendingCollectionChanges = vi.hoisted(() => vi.fn());

vi.mock('#lib/api/collection.js', () => ({ syncPendingCollectionChanges }));

beforeEach(() => {
	syncPendingCollectionChanges.mockReset();
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.resetModules();
});

async function loadStatusWithNavigatorOnline(online: boolean) {
	vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(online);
	return import('#lib/offline/status.svelte.js');
}

describe('offline connectivity status', () => {
	it.each([
		[{ online: false }, 'offline', 'Offline'],
		[{ online: false, pendingCount: 1 }, 'offline', 'Offline · 1 Änderung wartet'],
		[{ online: false, pendingCount: 3 }, 'offline', 'Offline · 3 Änderungen warten'],
		[{ online: false, pendingCount: 3, conflictCount: 1 }, 'offline', 'Offline · 1 Konflikt'],
		[{ conflictCount: 2, pendingCount: 3, syncError: 'failed' }, 'conflict', '2 Konflikte'],
		[
			{ syncError: 'failed', pendingCount: 3 },
			'error',
			'Synchronisierung fehlgeschlagen · 3 Änderungen warten'
		],
		[{ syncError: 'failed' }, 'error', 'Synchronisierung fehlgeschlagen'],
		[{ pendingCount: 1 }, 'pending', '1 Änderung wartet'],
		[{}, 'synchronized', 'Alles synchronisiert']
	])('describes %o as %s: %s', async (changes, state, label) => {
		const { syncState, syncStateLabel } = await import('#lib/offline/status.svelte.js');
		const status = {
			online: true,
			pendingCount: 0,
			conflictCount: 0,
			syncError: null,
			...changes
		};
		expect(syncState(status)).toBe(state);
		expect(syncStateLabel(status)).toBe(label);
	});

	it('checks the connection only when the browser cannot be trusted', async () => {
		const { shouldProbeConnectivity } = await import('#lib/offline/status.svelte.js');
		expect(shouldProbeConnectivity(true, false)).toBe(false);
		expect(shouldProbeConnectivity(false, false)).toBe(true);
		expect(shouldProbeConnectivity(true, true)).toBe(true);
	});

	it('does not probe the backend when the browser already reports offline', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const statusModule = await loadStatusWithNavigatorOnline(false);

		await expect(statusModule.refreshConnectivity()).resolves.toBe(false);
		expect(statusModule.getOfflineStatus().online).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('marks an offline service-worker reload as unreachable when the health probe fails', async () => {
		const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
		vi.stubGlobal('fetch', fetchMock);
		const statusModule = await loadStatusWithNavigatorOnline(true);

		await expect(statusModule.refreshConnectivity()).resolves.toBe(false);
		expect(statusModule.getOfflineStatus().online).toBe(false);
		expect(fetchMock).toHaveBeenCalledWith('/api/v1/health', {
			cache: 'no-store',
			credentials: 'same-origin'
		});
	});

	it('treats any HTTP response as network connectivity', async () => {
		const response = new Response('{}', { status: 503 });
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
		const statusModule = await loadStatusWithNavigatorOnline(true);

		await expect(statusModule.refreshConnectivity()).resolves.toBe(true);
		expect(statusModule.getOfflineStatus().online).toBe(true);
		// Chromium would keep the request open.
		expect(response.bodyUsed).toBe(true);
	});

	it('synchronizes queued changes when a previously offline backend becomes reachable', async () => {
		const onlineSpy = vi.spyOn(window.navigator, 'onLine', 'get');
		onlineSpy.mockReturnValue(false);
		const statusModule = await import('#lib/offline/status.svelte.js');
		await statusModule.refreshConnectivity();

		onlineSpy.mockReturnValue(true);
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
		syncPendingCollectionChanges.mockResolvedValue(undefined);
		await statusModule.reconnectAndSynchronize();

		expect(syncPendingCollectionChanges).toHaveBeenCalledOnce();
		expect(statusModule.getOfflineStatus().online).toBe(true);
	});
});
