import { refreshOfflineSnapshot, syncPendingCollectionChanges } from '#lib/api/collection.js';
import { discardAnswer } from '#lib/api/session.js';
import { errorMessage, UserError } from '#lib/errors/index.js';
import { getCachedProfile, getSnapshotTimestamp } from './database';
import { answeredChanges, listConflicts, listMutations } from './collection';

let online = $state(true);
let syncing = $state(false);
let pendingCount = $state(0);
let conflictCount = $state(0);
let lastSyncedAt = $state<string | null>(null);
let syncError = $state<string | null>(null);
let collectionRevision = $state(0);
/** The member whose queue the counts describe. */
let countedUserId: number | null = null;
let countedChanges: string[] = [];
let initialized = false;
let connectivityVersion = 0;

interface SyncStatusInput {
	online: boolean;
	pendingCount: number;
	conflictCount: number;
	syncError: string | null;
}

export type SyncState = 'offline' | 'conflict' | 'error' | 'pending' | 'synchronized';

export function syncState(status: SyncStatusInput): SyncState {
	if (!status.online) return 'offline';
	if (status.conflictCount > 0) return 'conflict';
	if (status.syncError) return 'error';
	return status.pendingCount > 0 ? 'pending' : 'synchronized';
}

export function syncStateLabel(status: SyncStatusInput): string {
	const { pendingCount, conflictCount } = status;
	const conflicts = conflictCount === 1 ? '1 Konflikt' : `${conflictCount} Konflikte`;
	const waiting = pendingCount === 1 ? '1 Änderung wartet' : `${pendingCount} Änderungen warten`;
	const details = conflictCount > 0 ? [conflicts] : pendingCount > 0 ? [waiting] : [];
	return {
		offline: ['Offline', ...details].join(' · '),
		conflict: conflicts,
		error: ['Synchronisierung fehlgeschlagen', ...details].join(' · '),
		pending: waiting,
		synchronized: 'Alles synchronisiert'
	}[syncState(status)];
}

export function shouldProbeConnectivity(reportedOnline: boolean, serviceWorkerControlled: boolean) {
	return !reportedOnline || serviceWorkerControlled;
}

export function getOfflineStatus() {
	return {
		get online() {
			return online;
		},
		get syncing() {
			return syncing;
		},
		get pendingCount() {
			return pendingCount;
		},
		get conflictCount() {
			return conflictCount;
		},
		get lastSyncedAt() {
			return lastSyncedAt;
		},
		get syncError() {
			return syncError;
		},
		/**
		 * Increases when the server has confirmed or refused changes, also those of other tabs.
		 * A change that was confirmed while it was saved does not count.
		 */
		get collectionRevision() {
			return collectionRevision;
		}
	};
}

export async function refreshOfflineStatus(): Promise<void> {
	const profile = await getCachedProfile().catch(() => null);
	if (!profile) {
		countedUserId = null;
		pendingCount = 0;
		conflictCount = 0;
		lastSyncedAt = null;
		syncError = null;
		return;
	}
	const [mutations, conflicts, timestamp] = await Promise.all([
		listMutations(profile.id),
		listConflicts(profile.id),
		getSnapshotTimestamp(profile.id)
	]);
	const waiting = mutations.map(({ mutation_id }) => mutation_id);
	const settled = countedChanges.some((id) => !waiting.includes(id) && !answeredChanges.has(id));
	if (countedUserId === profile.id && (settled || conflicts.length !== conflictCount))
		collectionRevision++;
	countedUserId = profile.id;
	countedChanges = waiting;
	pendingCount = mutations.length;
	conflictCount = conflicts.length;
	lastSyncedAt = timestamp;
}

/**
 * Ends an earlier error only after an answer or when nothing waits any more, because the message
 * must not disappear and return with every attempt. While another tab sends, there is no answer.
 */
async function sendWaitingChanges(): Promise<void> {
	const answer = await syncPendingCollectionChanges();
	await refreshOfflineStatus().catch(() => undefined);
	if (answer || pendingCount === 0) syncError = null;
}

export async function synchronizeNow(): Promise<void> {
	if (!online || syncing) return;
	syncing = true;
	try {
		await sendWaitingChanges();
	} catch (error) {
		syncError = errorMessage(error, 'Die Synchronisierung ist fehlgeschlagen.');
	} finally {
		syncing = false;
		await refreshOfflineStatus().catch(() => undefined);
	}
}

/** Sends waiting changes, then loads the catalogue and the collection again. Throws if either fails. */
export async function synchronizeDevice(): Promise<void> {
	if (!online) throw new UserError('Dafür brauchst du eine Internetverbindung.');
	syncing = true;
	try {
		await sendWaitingChanges();
		await refreshOfflineSnapshot();
	} finally {
		syncing = false;
		await refreshOfflineStatus().catch(() => undefined);
	}
}

export async function refreshConnectivity(): Promise<boolean> {
	const version = ++connectivityVersion;
	if (typeof navigator === 'undefined' || !navigator.onLine) {
		online = false;
		syncing = false;
		return false;
	}

	try {
		const response = await fetch('/api/v1/health', {
			cache: 'no-store',
			credentials: 'same-origin'
		});
		discardAnswer(response);
		if (version !== connectivityVersion) return online;
		online = true;
		return true;
	} catch {
		if (version !== connectivityVersion) return online;
		online = false;
		syncing = false;
		return false;
	}
}

export async function reconnectAndSynchronize(): Promise<void> {
	const wasOffline = !online;
	const reachable = await refreshConnectivity();
	if (wasOffline && reachable) await synchronizeNow();
}

export function initializeOfflineStatus(): void {
	if (initialized || typeof window === 'undefined') return;
	initialized = true;
	online = navigator.onLine;
	if (shouldProbeConnectivity(navigator.onLine, Boolean(navigator.serviceWorker?.controller))) {
		void refreshConnectivity();
	}
	void refreshOfflineStatus().catch(() => undefined);

	window.addEventListener('online', () => {
		void reconnectAndSynchronize();
	});
	window.addEventListener('offline', () => {
		connectivityVersion++;
		online = false;
		syncing = false;
	});
	window.addEventListener('lilly:offline-change', () => {
		void refreshOfflineStatus().catch(() => undefined);
	});
	window.setInterval(() => {
		if (!online) void reconnectAndSynchronize();
		else if ((pendingCount > 0 || syncError) && !syncing) void synchronizeNow();
	}, 5_000);

	if (typeof BroadcastChannel !== 'undefined') {
		const channel = new BroadcastChannel('lilly-offline');
		channel.addEventListener('message', () => {
			void refreshOfflineStatus().catch(() => undefined);
		});
	}
}
