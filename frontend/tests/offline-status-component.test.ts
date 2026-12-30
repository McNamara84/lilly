import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getCachedProfile: vi.fn(),
	listConflicts: vi.fn(),
	acceptConflictServerVersion: vi.fn(),
	reapplyConflictLocalVersion: vi.fn(),
	refreshOfflineStatus: vi.fn(),
	synchronizeNow: vi.fn(),
	activateWaitingServiceWorker: vi.fn()
}));

vi.mock('#lib/api/collection.js', () => ({}));
vi.mock('#lib/offline/database.js', () => ({ getCachedProfile: mocks.getCachedProfile }));
vi.mock('#lib/offline/collection.js', () => ({
	listConflicts: mocks.listConflicts,
	acceptConflictServerVersion: mocks.acceptConflictServerVersion,
	reapplyConflictLocalVersion: mocks.reapplyConflictLocalVersion
}));
vi.mock('#lib/offline/status.svelte.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/offline/status.svelte.js')>()),
	getOfflineStatus: () => status,
	refreshOfflineStatus: mocks.refreshOfflineStatus,
	synchronizeNow: mocks.synchronizeNow
}));
vi.mock('#lib/offline/pwa.svelte.js', () => ({
	getPwaState: () => pwa,
	activateWaitingServiceWorker: mocks.activateWaitingServiceWorker
}));

import OfflineStatus from '#lib/components/offline/OfflineStatus.svelte';
import { pwa, resetSyncStatus, status } from './fixtures/sync-status.svelte';

const serverEntry = {
	id: 30,
	issue_id: 20,
	issue_number: 1,
	title: 'Der Gott aus dem Eis',
	series_id: 10,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 1,
	condition_grade: 'Z3',
	status: 'owned',
	notes: null,
	revision: 2,
	created_at: '2026-08-15T01:00:00Z',
	updated_at: '2026-08-15T01:00:00Z'
};

const updateConflict = {
	mutation_id: 'update-conflict',
	user_id: 1,
	created_at: '2026-08-15T02:00:00Z',
	mutation: {
		mutation_id: 'update-conflict',
		user_id: 1,
		created_at: '2026-08-15T02:00:00Z',
		attempts: 0,
		last_error: null,
		operation: 'update',
		entry_id: 30,
		base_revision: 1,
		changes: { status: 'duplicate', condition_grade: 'Z1' }
	},
	server_entry: serverEntry,
	error: 'Der Serverstand ist neuer.',
	code: 'collection_revision_conflict',
	status: 'conflict'
} as const;

const createConflict = {
	mutation_id: 'create-conflict',
	user_id: 1,
	created_at: '2026-08-15T02:01:00Z',
	mutation: {
		mutation_id: 'create-conflict',
		user_id: 1,
		created_at: '2026-08-15T02:01:00Z',
		attempts: 0,
		last_error: null,
		operation: 'create',
		temp_entry_id: -1,
		entry: { issue_id: 20, condition_grade: null, status: 'owned' }
	},
	server_entry: null,
	error: 'Der Eintrag konnte nicht angelegt werden.',
	code: null,
	status: 'rejected'
} as const;

function change(changes: Partial<typeof status>) {
	Object.assign(status, changes);
	flushSync();
}

function wait(milliseconds: number) {
	vi.advanceTimersByTime(milliseconds);
	flushSync();
}

const line = () => screen.queryByTestId('offline-status');
const action = () => screen.queryByTestId('offline-status-action');

describe('OfflineStatus', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetSyncStatus();
		mocks.getCachedProfile.mockResolvedValue({ id: 1 });
		mocks.listConflicts.mockResolvedValue([]);
		mocks.acceptConflictServerVersion.mockResolvedValue(undefined);
		mocks.reapplyConflictLocalVersion.mockResolvedValue(undefined);
		mocks.refreshOfflineStatus.mockResolvedValue(undefined);
		mocks.synchronizeNow.mockResolvedValue(undefined);
		mocks.activateWaitingServiceWorker.mockResolvedValue(undefined);
	});

	afterEach(cleanup);

	it('announces an update failure while keeping the retry action available', () => {
		pwa.updateAvailable = true;
		pwa.updateError = 'Update interrupted. Please retry.';
		render(OfflineStatus, { member: true });
		expect(screen.getByRole('alert')).toHaveTextContent('Update interrupted. Please retry.');
		expect(screen.getByRole('button', { name: 'Jetzt aktualisieren' })).toBeEnabled();
	});

	it('shows both conflict variants and applies both resolution strategies', async () => {
		status.conflictCount = 2;
		mocks.listConflicts.mockResolvedValue([updateConflict, createConflict]);
		render(OfflineStatus, { member: true });

		await userEvent.click(screen.getByTestId('offline-status-action'));
		expect(await screen.findByTestId('conflict-panel')).toHaveTextContent('Server');
		expect(screen.getByTestId('conflict-panel')).toHaveTextContent('Kein Eintrag');
		expect(screen.getByTestId('conflict-panel')).toHaveTextContent('duplicate');
		expect(screen.getByTestId('conflict-panel')).toHaveTextContent('owned');

		await userEvent.click(screen.getByRole('button', { name: 'Lokalen Stand erneut anwenden' }));
		expect(mocks.reapplyConflictLocalVersion).toHaveBeenCalledWith(updateConflict);
		expect(mocks.synchronizeNow).toHaveBeenCalledOnce();

		await userEvent.click(screen.getByRole('button', { name: 'Serverstand übernehmen' }));
		expect(mocks.acceptConflictServerVersion).toHaveBeenCalledWith(createConflict);
		expect(mocks.refreshOfflineStatus).toHaveBeenCalledOnce();
		await waitFor(() => expect(screen.queryByTestId('conflict-panel')).not.toBeInTheDocument());

		// The next press looks for new conflicts instead of closing a panel that nobody sees.
		await userEvent.click(screen.getByTestId('offline-status-action'));
		expect(mocks.listConflicts).toHaveBeenCalledTimes(2);
	});

	it('forgets the conflicts of a member who signed out', async () => {
		status.conflictCount = 1;
		mocks.listConflicts.mockResolvedValue([createConflict]);
		const { rerender } = render(OfflineStatus, { member: true });
		await userEvent.click(screen.getByTestId('offline-status-action'));
		expect(await screen.findByTestId('conflict-panel')).toBeInTheDocument();
		expect(action()).toHaveAttribute('aria-expanded', 'true');

		await rerender({ member: false });
		expect(screen.queryByTestId('conflict-panel')).not.toBeInTheDocument();
		await rerender({ member: true });
		expect(screen.queryByTestId('conflict-panel')).not.toBeInTheDocument();
		expect(action()).toHaveAttribute('aria-expanded', 'false');
	});

	it.each([
		[null, 'Die Änderung konnte nicht synchronisiert werden.'],
		['not_found', 'Die Änderung konnte nicht synchronisiert werden.'],
		['entry_reserved_by_trade', 'Dieses Exemplar gehört zu einem angenommenen Tausch.'],
		['collection_revision_conflict', 'Welcher Stand soll gelten?']
	])('explains a stored conflict with the code %s in German', async (code, message) => {
		status.conflictCount = 1;
		mocks.listConflicts.mockResolvedValue([
			{ ...createConflict, code, error: 'Collection entry 7 not found' }
		]);
		render(OfflineStatus, { member: true });

		await userEvent.click(screen.getByTestId('offline-status-action'));
		const panel = await screen.findByTestId('conflict-panel');
		expect(panel).toHaveTextContent(message);
		expect(panel).not.toHaveTextContent('not found');
	});

	it('handles an unavailable cached profile without opening an empty conflict panel', async () => {
		status.conflictCount = 1;
		mocks.getCachedProfile.mockRejectedValue(new Error('IndexedDB unavailable'));
		render(OfflineStatus, { member: true });

		await userEvent.click(screen.getByTestId('offline-status-action'));

		expect(mocks.listConflicts).not.toHaveBeenCalled();
		expect(screen.queryByTestId('conflict-panel')).not.toBeInTheDocument();
	});

	describe('as time passes', () => {
		beforeEach(() => vi.useFakeTimers());
		afterEach(() => {
			cleanup();
			vi.useRealTimers();
		});

		it('says nothing while everything is synchronized', () => {
			render(OfflineStatus, { member: true });
			expect(screen.getByTestId('sync-status')).toHaveAttribute('data-state', 'synchronized');
			wait(10_000);
			expect(line()).not.toBeInTheDocument();
		});

		it('tells visitors only about a new version', () => {
			Object.assign(status, { online: false, conflictCount: 1, pendingCount: 1 });
			pwa.updateAvailable = true;
			render(OfflineStatus, { member: false });
			wait(10_000);
			expect(line()).not.toBeInTheDocument();
			expect(screen.getByTestId('pwa-update-notice')).toHaveTextContent(
				'Eine neue App-Version ist verfügbar.'
			);
		});

		it('reports waiting changes only after two seconds', () => {
			render(OfflineStatus, { member: true });
			change({ pendingCount: 1 });
			expect(screen.getByTestId('sync-status')).toHaveAttribute('data-state', 'pending');
			wait(1_900);
			expect(line()).not.toBeInTheDocument();
			// The count changes, but something has been waiting all the time.
			change({ pendingCount: 2 });
			wait(100);
			expect(line()).toHaveTextContent('2 Änderungen warten');
		});

		it('hides a change that was saved at once', () => {
			render(OfflineStatus, { member: true });
			change({ pendingCount: 1 });
			wait(1_000);
			change({ pendingCount: 0 });
			wait(10_000);
			expect(line()).not.toBeInTheDocument();
		});

		it.each([
			[{ online: false }, 'Offline'],
			[{ syncError: 'failed' }, 'Synchronisierung fehlgeschlagen'],
			[{ conflictCount: 1 }, '1 Konflikt']
		])('reports %o at once', (changes, text) => {
			render(OfflineStatus, { member: true });
			change(changes);
			expect(line()).toHaveTextContent(text);
		});

		it('confirms the end of a visible problem for three seconds', () => {
			render(OfflineStatus, { member: true });
			change({ online: false, pendingCount: 1 });
			change({ online: true });
			// The line is visible already, so there is no reason to hide it for two seconds.
			expect(line()).toHaveTextContent('1 Änderung wartet');
			change({ pendingCount: 0 });
			expect(line()).toHaveTextContent('Alles synchronisiert');
			expect(action()).not.toBeInTheDocument();
			wait(2_900);
			expect(line()).toBeInTheDocument();
			wait(100);
			expect(line()).not.toBeInTheDocument();
		});

		it('does not claim that everything is synchronized while the next change waits', () => {
			render(OfflineStatus, { member: true });
			change({ online: false });
			change({ online: true });
			expect(line()).toHaveTextContent('Alles synchronisiert');
			change({ pendingCount: 1 });
			expect(line()).not.toBeInTheDocument();
			wait(2_000);
			expect(line()).toHaveTextContent('1 Änderung wartet');
		});
	});

	it.each([
		[{ conflictCount: 1 }, 'Konflikte ansehen'],
		[{ online: false, conflictCount: 1 }, 'Konflikte ansehen'],
		[{ syncError: 'failed' }, 'Erneut versuchen'],
		[{ online: false }, null]
	])('offers the action that helps with %o', (changes, name) => {
		Object.assign(status, changes);
		render(OfflineStatus, { member: true });
		if (name === null) expect(action()).not.toBeInTheDocument();
		else expect(action()).toHaveAccessibleName(name);
	});

	it('sends waiting changes on request and shows that it is busy', async () => {
		vi.useFakeTimers();
		render(OfflineStatus, { member: true });
		change({ pendingCount: 1 });
		wait(2_000);
		vi.useRealTimers();
		expect(action()).toHaveAccessibleName('Jetzt synchronisieren');
		await userEvent.click(action()!);
		expect(mocks.synchronizeNow).toHaveBeenCalledOnce();

		change({ syncing: true });
		expect(action()).toHaveAccessibleName('Wird synchronisiert …');
		expect(action()).toBeDisabled();
		expect(line()).toHaveTextContent('1 Änderung wartet');
	});

	it('stays calm while a failed attempt is repeated every five seconds', async () => {
		Object.assign(status, { syncError: 'failed', pendingCount: 1 });
		render(OfflineStatus, { member: true });
		const text = line()!.textContent;
		change({ syncing: true });
		expect(line()!.textContent).toBe(text);
		expect(action()).toBeEnabled();
		change({ syncing: false });

		mocks.synchronizeNow.mockImplementation(async () => change({ syncing: true }));
		await userEvent.click(action()!);
		expect(action()).toHaveAccessibleName('Wird synchronisiert …');
		expect(action()).toBeDisabled();
		change({ syncing: false });
		expect(line()!.textContent).toBe(text);

		change({ syncing: true });
		expect(line()!.textContent).toBe(text);
	});

	it('announces the text without its button in an area that exists from the start', () => {
		render(OfflineStatus, { member: true });
		const areas = [...document.querySelectorAll('[aria-live="polite"]')];
		change({ syncError: 'failed' });
		pwa.updateAvailable = true;
		flushSync();
		const announced = areas.map((area) => area.textContent?.trim());
		expect(announced).toEqual([
			'Eine neue App-Version ist verfügbar.',
			'Synchronisierung fehlgeschlagen'
		]);
	});

	it('shows a new version and a conflict below each other and makes room for both', () => {
		// jsdom has no layout: every visible line counts as 36 pixels here.
		vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
			this: HTMLElement
		) {
			return 36 * this.querySelectorAll('.line').length;
		});
		const space = () => document.documentElement.style.getPropertyValue('--status-height');
		pwa.updateAvailable = true;
		status.conflictCount = 1;
		const { unmount } = render(OfflineStatus, { member: true });
		flushSync();

		expect(line()!.compareDocumentPosition(screen.getByTestId('pwa-update-notice'))).toBe(
			Node.DOCUMENT_POSITION_PRECEDING
		);
		expect(space()).toBe('72px');
		unmount();
		expect(space()).toBe('');
		vi.restoreAllMocks();
	});
});
