import type { getOfflineStatus } from '#lib/offline/status.svelte.js';
import type { getPwaState } from '#lib/offline/pwa.svelte.js';

type Writable<T> = { -readonly [Key in keyof T]: T[Key] };

/** A status that a test can change while a component shows it. */
export const status: Writable<ReturnType<typeof getOfflineStatus>> = $state({
	online: true,
	syncing: false,
	pendingCount: 0,
	conflictCount: 0,
	lastSyncedAt: null,
	syncError: null,
	collectionRevision: 0
});

export const pwa: Writable<ReturnType<typeof getPwaState>> = $state({
	canInstall: false,
	updateAvailable: false,
	updateError: null
});

export function resetSyncStatus() {
	Object.assign(status, {
		online: true,
		syncing: false,
		pendingCount: 0,
		conflictCount: 0,
		lastSyncedAt: null,
		syncError: null,
		collectionRevision: 0
	});
	Object.assign(pwa, { canInstall: false, updateAvailable: false, updateError: null });
}
