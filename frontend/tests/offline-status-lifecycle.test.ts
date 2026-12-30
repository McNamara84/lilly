import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	syncPendingCollectionChanges: vi.fn(),
	refreshOfflineSnapshot: vi.fn(),
	getCachedProfile: vi.fn(),
	getSnapshotTimestamp: vi.fn(),
	listMutations: vi.fn(),
	listConflicts: vi.fn()
}));

vi.mock('#lib/api/collection.js', () => ({
	syncPendingCollectionChanges: mocks.syncPendingCollectionChanges,
	refreshOfflineSnapshot: mocks.refreshOfflineSnapshot
}));
vi.mock('#lib/offline/database.js', () => ({
	getCachedProfile: mocks.getCachedProfile,
	getSnapshotTimestamp: mocks.getSnapshotTimestamp
}));
vi.mock('#lib/offline/collection.js', () => ({
	answeredChanges: new Set(),
	listMutations: mocks.listMutations,
	listConflicts: mocks.listConflicts
}));

describe('offline status lifecycle', () => {
	it('does not let a late health response overwrite a newer offline event', async () => {
		vi.stubGlobal('navigator', { onLine: true });
		vi.stubGlobal('BroadcastChannel', undefined);
		vi.spyOn(window, 'setInterval').mockImplementation(() =>
			globalThis.setTimeout(() => undefined, 0)
		);
		const listeners = new Map<string, EventListener>();
		vi.spyOn(window, 'addEventListener').mockImplementation((name, listener) => {
			listeners.set(name, listener as EventListener);
		});
		const response = Promise.withResolvers<Response>();
		vi.stubGlobal(
			'fetch',
			vi.fn(() => response.promise)
		);
		const module = await import('#lib/offline/status.svelte.js');
		module.initializeOfflineStatus();
		const pending = module.refreshConnectivity();
		listeners.get('offline')!(new Event('offline'));
		response.resolve(new Response());
		expect(await pending).toBe(false);
		expect(module.getOfflineStatus().online).toBe(false);
	});

	it.each(['success', 'failure'])(
		'ignores an older probe %s after a newer probe has completed',
		async (outcome) => {
			vi.stubGlobal('navigator', { onLine: true });
			const response = Promise.withResolvers<Response>();
			const fetch = vi.fn().mockReturnValueOnce(response.promise);
			if (outcome === 'success') fetch.mockRejectedValueOnce(new TypeError('now offline'));
			else fetch.mockResolvedValueOnce(new Response());
			vi.stubGlobal('fetch', fetch);
			const module = await import('#lib/offline/status.svelte.js');
			const older = module.refreshConnectivity();
			const latest = await module.refreshConnectivity();
			if (outcome === 'success') response.resolve(new Response());
			else response.reject(new TypeError('old offline result'));
			expect(await older).toBe(latest);
			expect(module.getOfflineStatus().online).toBe(latest);
		}
	);
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mocks.getCachedProfile.mockResolvedValue({ id: 7 });
		mocks.getSnapshotTimestamp.mockResolvedValue('2026-08-15T03:04:05Z');
		mocks.listMutations.mockResolvedValue([{}]);
		mocks.listConflicts.mockResolvedValue([{}, {}]);
		mocks.syncPendingCollectionChanges.mockResolvedValue(undefined);
		mocks.refreshOfflineSnapshot.mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('refreshes user-scoped queue, conflict and snapshot metadata', async () => {
		const module = await import('#lib/offline/status.svelte.js');

		await module.refreshOfflineStatus();

		expect(module.getOfflineStatus()).toMatchObject({
			pendingCount: 1,
			conflictCount: 2,
			lastSyncedAt: '2026-08-15T03:04:05Z'
		});
		expect(mocks.listMutations).toHaveBeenCalledWith(7);
		expect(mocks.listConflicts).toHaveBeenCalledWith(7);
		expect(mocks.getSnapshotTimestamp).toHaveBeenCalledWith(7);
	});

	it('reports confirmed and parked changes, but not the first look at the queue', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		const revision = () => module.getOfflineStatus().collectionRevision;
		const show = async (pending: number, conflicts: number) => {
			mocks.listMutations.mockResolvedValue(
				Array.from({ length: pending }, (_, index) => ({ mutation_id: String(index) }))
			);
			mocks.listConflicts.mockResolvedValue(Array(conflicts).fill({}));
			await module.refreshOfflineStatus();
		};
		await show(2, 1);
		expect(revision()).toBe(0);
		await show(3, 1); // a new local change
		expect(revision()).toBe(0);
		await show(1, 1); // sent, by this or another tab
		expect(revision()).toBe(1);
		await show(0, 2); // parked
		expect(revision()).toBe(2);
		await show(0, 1); // resolved
		expect(revision()).toBe(3);
		mocks.getCachedProfile.mockResolvedValue({ id: 8 });
		await show(0, 0); // another member
		expect(revision()).toBe(3);
		mocks.getCachedProfile.mockResolvedValue(null);
		await show(0, 0); // signed out
		mocks.getCachedProfile.mockResolvedValue({ id: 8 });
		await show(0, 1); // the first look after signing in again
		expect(revision()).toBe(3);
	});

	it('clears private status when no cached profile can be read', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		await module.refreshOfflineStatus();
		mocks.getCachedProfile.mockRejectedValue(new Error('IndexedDB unavailable'));

		await module.refreshOfflineStatus();

		expect(module.getOfflineStatus()).toMatchObject({
			pendingCount: 0,
			conflictCount: 0,
			lastSyncedAt: null
		});
	});

	it('serializes manual synchronization and refreshes status afterwards', async () => {
		let finish: (() => void) | undefined;
		mocks.syncPendingCollectionChanges.mockImplementation(
			() => new Promise<void>((resolve) => (finish = resolve))
		);
		const module = await import('#lib/offline/status.svelte.js');

		const first = module.synchronizeNow();
		expect(module.getOfflineStatus().syncing).toBe(true);
		await module.synchronizeNow();
		expect(mocks.syncPendingCollectionChanges).toHaveBeenCalledOnce();
		finish?.();
		await first;

		expect(module.getOfflineStatus()).toMatchObject({
			syncing: false,
			syncError: null,
			pendingCount: 1
		});
	});

	it('reports typed and untyped synchronization failures', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await module.synchronizeNow();
		expect(module.getOfflineStatus().syncError).toBe(
			'Die Synchronisierung ist fehlgeschlagen. LILLY ist gerade nicht erreichbar. Bitte prüfe deine Internetverbindung.'
		);

		mocks.syncPendingCollectionChanges.mockRejectedValueOnce('unknown');
		await module.synchronizeNow();
		expect(module.getOfflineStatus().syncError).toBe(
			'Die Synchronisierung ist fehlgeschlagen. Bitte versuche es erneut.'
		);
	});

	it('keeps an error until an attempt succeeds, so that it does not flicker', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await module.synchronizeNow();
		const error = module.getOfflineStatus().syncError;
		expect(error).not.toBeNull();

		const attempt = Promise.withResolvers<{ results: [] }>();
		mocks.syncPendingCollectionChanges.mockReturnValueOnce(attempt.promise);
		const retry = module.synchronizeNow();
		expect(module.getOfflineStatus()).toMatchObject({ syncing: true, syncError: error });
		attempt.resolve({ results: [] });
		await retry;
		expect(module.getOfflineStatus().syncError).toBeNull();
	});

	it.each(['synchronizeNow', 'synchronizeDevice'] as const)(
		'keeps an error in %s while another tab sends the changes',
		async (synchronize) => {
			const module = await import('#lib/offline/status.svelte.js');
			mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new TypeError('Failed to fetch'));
			await module.synchronizeNow();
			const error = module.getOfflineStatus().syncError;
			expect(error).not.toBeNull();

			mocks.syncPendingCollectionChanges.mockResolvedValue(null);
			await module[synchronize]();
			expect(module.getOfflineStatus()).toMatchObject({ syncError: error, pendingCount: 1 });

			mocks.listMutations.mockResolvedValue([]);
			await module[synchronize]();
			expect(module.getOfflineStatus()).toMatchObject({ syncError: null, pendingCount: 0 });
		}
	);

	it('forgets the error of a member who signed out', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await module.synchronizeNow();
		mocks.getCachedProfile.mockResolvedValue(null);
		await module.refreshOfflineStatus();
		expect(module.getOfflineStatus().syncError).toBeNull();
	});

	it('sends waiting changes before it loads the collection of a device again', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		const sent = Promise.withResolvers<void>();
		mocks.syncPendingCollectionChanges.mockReturnValueOnce(sent.promise);
		const synchronized = module.synchronizeDevice();
		expect(module.getOfflineStatus().syncing).toBe(true);
		expect(mocks.refreshOfflineSnapshot).not.toHaveBeenCalled();

		sent.resolve();
		await synchronized;
		expect(mocks.refreshOfflineSnapshot).toHaveBeenCalledOnce();
		// The caller may rely on the counts, for example to mention conflicts.
		expect(module.getOfflineStatus()).toMatchObject({
			syncing: false,
			conflictCount: 2,
			lastSyncedAt: '2026-08-15T03:04:05Z'
		});
	});

	it('passes on a failure of either step and does not load over unsent changes', async () => {
		const module = await import('#lib/offline/status.svelte.js');
		mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new Error('not sent'));
		await expect(module.synchronizeDevice()).rejects.toThrow('not sent');
		expect(mocks.refreshOfflineSnapshot).not.toHaveBeenCalled();
		expect(module.getOfflineStatus().syncing).toBe(false);

		mocks.refreshOfflineSnapshot.mockRejectedValueOnce(new Error('not loaded'));
		await expect(module.synchronizeDevice()).rejects.toThrow('not loaded');
		expect(module.getOfflineStatus().syncing).toBe(false);
	});

	it('does not try to synchronize a device without a connection', async () => {
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const module = await import('#lib/offline/status.svelte.js');
		await module.refreshConnectivity();
		await expect(module.synchronizeDevice()).rejects.toThrow(
			'Dafür brauchst du eine Internetverbindung.'
		);
		expect(mocks.syncPendingCollectionChanges).not.toHaveBeenCalled();
	});

	it('does not synchronize while connectivity is offline', async () => {
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const module = await import('#lib/offline/status.svelte.js');
		await module.refreshConnectivity();

		await module.synchronizeNow();

		expect(mocks.syncPendingCollectionChanges).not.toHaveBeenCalled();
	});

	it('wires browser, polling and cross-tab events once', async () => {
		let reportedOnline = true;
		vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => reportedOnline);
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: { controller: {} }
		});
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
		let intervalHandler: (() => void) | undefined;
		vi.spyOn(window, 'setInterval').mockImplementation((handler: TimerHandler) => {
			intervalHandler = handler as () => void;
			return globalThis.setTimeout(() => undefined, 0);
		});
		let channelMessage: (() => void) | undefined;
		const channelCreated = vi.fn();
		class BroadcastChannelMock {
			constructor(name: string) {
				channelCreated(name);
			}

			addEventListener(_type: string, handler: () => void) {
				channelMessage = handler;
			}
		}
		vi.stubGlobal('BroadcastChannel', BroadcastChannelMock);
		const module = await import('#lib/offline/status.svelte.js');

		module.initializeOfflineStatus();
		module.initializeOfflineStatus();
		await vi.waitFor(() => expect(mocks.getCachedProfile).toHaveBeenCalled());
		expect(window.setInterval).toHaveBeenCalledWith(expect.any(Function), 5_000);
		expect(channelCreated).toHaveBeenCalledWith('lilly-offline');

		window.dispatchEvent(new Event('offline'));
		expect(module.getOfflineStatus().online).toBe(false);
		reportedOnline = true;
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(mocks.syncPendingCollectionChanges).toHaveBeenCalledOnce());

		window.dispatchEvent(new Event('lilly:offline-change'));
		channelMessage?.();
		await vi.waitFor(() => expect(mocks.getCachedProfile.mock.calls.length).toBeGreaterThan(2));
		await vi.waitFor(() => expect(module.getOfflineStatus().syncing).toBe(false));
		intervalHandler?.();
		await vi.waitFor(() => expect(mocks.syncPendingCollectionChanges).toHaveBeenCalledTimes(2));
		await vi.waitFor(() => expect(module.getOfflineStatus().syncing).toBe(false));
		mocks.listMutations.mockResolvedValue([]);
		await module.refreshOfflineStatus();
		intervalHandler?.();
		expect(mocks.syncPendingCollectionChanges).toHaveBeenCalledTimes(2);

		// Another tab may have sent the changes that this one failed to send.
		mocks.syncPendingCollectionChanges.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await module.synchronizeNow();
		intervalHandler?.();
		await vi.waitFor(() => expect(module.getOfflineStatus().syncError).toBeNull());
		expect(mocks.syncPendingCollectionChanges).toHaveBeenCalledTimes(4);

		reportedOnline = false;
		window.dispatchEvent(new Event('offline'));
		intervalHandler?.();
		await vi.waitFor(() => expect(module.getOfflineStatus().online).toBe(false));
		Reflect.deleteProperty(navigator, 'serviceWorker');
	});
});
