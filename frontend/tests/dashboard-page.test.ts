import 'fake-indexeddb/auto';
import { tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { refreshConnectivity, synchronizeNow } from '#lib/offline/status.svelte.js';
import {
	clearOfflineUserData,
	getCachedDashboardStats,
	resetOfflineDatabaseForTests
} from '#lib/offline/database.js';
import type { CachedDashboardStats } from '#lib/offline/types.js';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import DashboardPage from '../src/routes/+page.svelte';
import { readingProgress } from './fixtures/reading';
import { rememberOAuthReturn, takeOAuthReturn } from '#lib/utils/sign-in-return.js';

const mockGetAuthState = vi.fn();
const mockPerformLogout = vi.fn();
const mockFetchCollectionStats = vi.fn();
const mockSyncChanges = vi.fn();
const mockFetchMatches = vi.fn();
const mockOpenTrades = vi.fn();
const mockShelf = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState(),
	performLogout: () => mockPerformLogout()
}));

vi.mock('#lib/api/collection.js', () => ({
	fetchCollectionStats: () => mockFetchCollectionStats(),
	fetchCollection: (...args: unknown[]) => mockShelf(...args),
	syncPendingCollectionChanges: () => mockSyncChanges()
}));

// Uses the real database, but lets a test delay a single answer.
vi.mock('#lib/offline/database.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/offline/database.js')>();
	return {
		...original,
		getCachedDashboardStats: vi.fn(original.getCachedDashboardStats)
	};
});

vi.mock('#lib/api/series.js', () => ({
	fetchSeries: vi.fn(async () => []),
	fetchSeriesIssues: vi.fn(async () => ({ data: [] }))
}));
vi.mock('#lib/api/trades.js', () => ({
	fetchOpenTrades: (...args: unknown[]) => mockOpenTrades(...args),
	fetchMatches: (...args: unknown[]) => mockFetchMatches(...args)
}));

const mockReading = vi.hoisted(() => ({
	fetchReadNovelIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

describe('Dashboard Page', () => {
	it.each(['cancelled', 'failed'] as const)('handles a %s logout', async (outcome) => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Collector' },
			isLoading: false
		});
		if (outcome === 'cancelled') mockPerformLogout.mockResolvedValue(false);
		else mockPerformLogout.mockRejectedValue(new Error('offline'));
		render(DashboardPage);
		await userEvent.click(screen.getByTestId('logout-button'));
		if (outcome === 'cancelled') expect(goto).not.toHaveBeenCalled();
		else expect(goto).toHaveBeenCalledWith('/login', { replace: true });
	});

	beforeEach(() => {
		vi.clearAllMocks();
		mockPerformLogout.mockResolvedValue(undefined);
		mockFetchCollectionStats.mockReset().mockResolvedValue({
			total_owned: 0,
			total_duplicate: 0,
			total_wanted: 0,
			unique_series: 0,
			overall_progress_percent: 0,
			series_stats: []
		});
		mockOpenTrades.mockResolvedValue({ data: [] });
		mockShelf.mockResolvedValue({ data: [] });
		mockFetchMatches.mockResolvedValue({ data: [], page: 1, per_page: 3, total: 0 });
		mockReading.fetchReadingProgress.mockResolvedValue([]);
	});

	it('renders welcome header with user display name', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Max Mustermann',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.getByTestId('welcome-header')).toBeInTheDocument();
		expect(screen.getByText(/Hallo, Max Mustermann/i)).toBeInTheDocument();
	});

	it('shows the release notes after the collection actions', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Collector' },
			isLoading: false
		});
		render(DashboardPage);

		const notes = screen.getByTestId('release-notes');
		expect(notes).toHaveTextContent('Initiale Alpha-Version');
		expect(
			screen.getByTestId('quick-links').compareDocumentPosition(notes) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});

	it('renders stats cards with zero values', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.getByTestId('stats-row')).toBeInTheDocument();
		expect(screen.getByText(/Gesamte Hefte/i)).toBeInTheDocument();
		expect(screen.getByText(/Sammlungsfortschritt/i)).toBeInTheDocument();
		expect(screen.getByText(/Tauschbar/i)).toBeInTheDocument();
		expect(screen.getByText(/Gesucht/i)).toBeInTheDocument();
		expect(await screen.findAllByText('0')).toHaveLength(3);
	});

	describe('collection totals', () => {
		const totals = {
			total_owned: 42,
			total_duplicate: 5,
			total_wanted: 3,
			overall_progress_percent: 65.5,
			series_stats: []
		};

		async function setOnline(value: boolean) {
			vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
			await refreshConnectivity();
		}

		beforeEach(async () => {
			await resetOfflineDatabaseForTests();
			mockGetAuthState.mockReturnValue({
				isAuthenticated: true,
				user: { id: 1, display_name: 'Collector' },
				isLoading: false
			});
			vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response()));
			await setOnline(true);
		});

		afterEach(async () => {
			vi.restoreAllMocks();
			await refreshConnectivity();
			vi.unstubAllGlobals();
		});

		it('distinguishes loading and failure from a real zero and retries in place', async () => {
			const pending = Promise.withResolvers();
			mockFetchCollectionStats.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(totals);
			render(DashboardPage);
			expect(screen.getAllByText('—')).toHaveLength(4);
			expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
			pending.reject(new Error('Unavailable'));
			await screen.findByTestId('stats-error');
			expect(screen.getAllByText('—')).toHaveLength(4);
			await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
			expect(await screen.findByText('42')).toBeInTheDocument();
			expect(screen.queryByTestId('stats-error')).not.toBeInTheDocument();
		});

		it('shows dated totals after an offline restart and refreshes on reconnect', async () => {
			mockFetchCollectionStats.mockResolvedValueOnce(totals);
			const page = render(DashboardPage);
			await screen.findByText('42');
			page.unmount();

			await setOnline(false);
			mockFetchCollectionStats.mockResolvedValueOnce({ ...totals, total_owned: 43 });
			render(DashboardPage);
			expect(await screen.findByText(/Stand:/)).toHaveTextContent(/\d{4}/);
			for (const value of ['42', '65.5%', '5', '3'])
				expect(screen.getByText(value)).toBeInTheDocument();
			expect(mockFetchCollectionStats).toHaveBeenCalledTimes(1);

			await setOnline(true);
			expect(await screen.findByText('43')).toBeInTheDocument();
			expect(screen.queryByText(/Stand:/)).not.toBeInTheDocument();
		});

		it.each(['answer', 'failure'])(
			'does not replace a newer result with a late %s',
			async (late) => {
				const pending = Promise.withResolvers();
				mockFetchCollectionStats.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(totals);
				render(DashboardPage);
				await setOnline(false);
				await screen.findByTestId('stats-error');
				await setOnline(true);
				await screen.findByText('42');
				if (late === 'answer') pending.resolve({ ...totals, total_owned: 10 });
				else pending.reject(new Error('Unavailable'));
				await pending.promise.catch(() => undefined);
				await tick();
				expect(screen.getByText('42')).toBeInTheDocument();
			}
		);

		it('ignores late trade and shelf data and a reading error after reconnecting', async () => {
			const pending = Promise.withResolvers();
			const reading = Promise.withResolvers();
			mockOpenTrades.mockReturnValueOnce(pending.promise);
			mockFetchMatches.mockReturnValueOnce(pending.promise);
			mockShelf.mockReturnValueOnce(pending.promise);
			mockReading.fetchReadingProgress.mockReturnValueOnce(reading.promise);
			render(DashboardPage);
			await setOnline(false);
			await screen.findByText('Zum Regal');
			mockReading.fetchReadingProgress.mockResolvedValueOnce([readingProgress({ read_count: 5 })]);
			await setOnline(true);
			await screen.findByText('5 gelesen');
			pending.resolve({ data: [{ ...proposal, ...copy }] });
			reading.reject(new Error('offline'));
			await Promise.allSettled([pending.promise, reading.promise]);
			await tick();
			expect(screen.getByTestId('trade-spotlight')).toHaveTextContent('Dein nächster Tausch');
			expect(screen.queryByTestId('member-shelf')).toBeNull();
			expect(screen.getByText('5 gelesen')).toBeInTheDocument();
		});

		it('does not replace a newer result with saved totals that arrive late', async () => {
			const pending = Promise.withResolvers<CachedDashboardStats | null>();
			vi.mocked(getCachedDashboardStats).mockReturnValueOnce(pending.promise);
			mockFetchCollectionStats.mockResolvedValueOnce(totals);
			await setOnline(false);
			render(DashboardPage);
			await waitFor(() => expect(getCachedDashboardStats).toHaveBeenCalled());
			await setOnline(true);
			await screen.findByText('42');

			pending.resolve({ ...totals, total_owned: 10, savedAt: Date.now() });
			await new Promise((resolve) => setTimeout(resolve));
			expect(screen.getByText('42')).toBeInTheDocument();
			expect(screen.queryByText(/Stand:/)).not.toBeInTheDocument();
		});

		it('uses the cache for a network failure but not for a rejected API request', async () => {
			mockFetchCollectionStats
				.mockResolvedValueOnce(totals)
				.mockRejectedValueOnce(new TypeError('Offline'))
				.mockRejectedValueOnce(new Error('Request rejected'));
			const page = render(DashboardPage);
			await screen.findByText('42');
			page.unmount();
			const disconnected = render(DashboardPage);
			await screen.findByText(/Stand:/);
			expect(screen.getByText('42')).toBeInTheDocument();
			disconnected.unmount();
			render(DashboardPage);
			await screen.findByTestId('stats-error');
			expect(screen.queryByText('42')).not.toBeInTheDocument();
		});

		it('offers a retry with the saved totals when only the request fails', async () => {
			mockFetchCollectionStats
				.mockResolvedValueOnce(totals)
				.mockRejectedValueOnce(new TypeError('Failed to fetch'))
				.mockResolvedValueOnce({ ...totals, total_owned: 43 });
			const page = render(DashboardPage);
			await screen.findByText('42');
			page.unmount();

			render(DashboardPage);
			expect(await screen.findByText(/Stand:/)).not.toHaveTextContent('Offline');
			expect(screen.getByText('42')).toBeInTheDocument();
			await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
			expect(await screen.findByText('43')).toBeInTheDocument();
			expect(screen.queryByText(/Stand:/)).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
		});

		it('offers no retry while the device is offline', async () => {
			mockFetchCollectionStats.mockResolvedValueOnce(totals);
			const page = render(DashboardPage);
			await screen.findByText('42');
			page.unmount();

			await setOnline(false);
			render(DashboardPage);
			expect(await screen.findByText(/Stand:/)).toHaveTextContent('Offline');
			expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
		});

		it('keeps the figures visible while they are refreshed after a synchronisation', async () => {
			const pending = Promise.withResolvers();
			mockFetchCollectionStats.mockResolvedValueOnce(totals).mockReturnValueOnce(pending.promise);
			mockSyncChanges.mockRejectedValueOnce(new Error('Unavailable'));
			render(DashboardPage);
			await screen.findByText('42');

			await synchronizeNow();
			await waitFor(() => expect(mockFetchCollectionStats).toHaveBeenCalledTimes(2));
			expect(screen.getByText('42')).toBeInTheDocument();
			expect(screen.queryByText('—')).not.toBeInTheDocument();

			pending.resolve({ ...totals, total_owned: 43 });
			expect(await screen.findByText('43')).toBeInTheDocument();
		});

		it('keeps the error message visible while the figures are requested again', async () => {
			const pending = Promise.withResolvers();
			mockFetchCollectionStats
				.mockRejectedValueOnce(new Error('Unavailable'))
				.mockReturnValueOnce(pending.promise);
			mockSyncChanges.mockRejectedValueOnce(new Error('Unavailable'));
			render(DashboardPage);
			await screen.findByTestId('stats-error');

			await synchronizeNow();
			await waitFor(() => expect(mockFetchCollectionStats).toHaveBeenCalledTimes(2));
			expect(screen.getByTestId('stats-error')).toBeInTheDocument();

			pending.resolve(totals);
			expect(await screen.findByText('42')).toBeInTheDocument();
			expect(screen.queryByTestId('stats-error')).not.toBeInTheDocument();
		});

		it('hides the figures at once when another account signs in', async () => {
			const session = new SvelteMap([['user', { id: 1, display_name: 'Collector' }]]);
			mockGetAuthState.mockReturnValue({
				isAuthenticated: true,
				isLoading: false,
				get user() {
					return session.get('user');
				}
			});
			mockFetchCollectionStats
				.mockResolvedValueOnce(totals)
				.mockReturnValueOnce(new Promise(() => undefined));
			render(DashboardPage);
			await screen.findByText('42');

			session.set('user', { id: 2, display_name: 'Someone else' });
			await waitFor(() => expect(mockFetchCollectionStats).toHaveBeenCalledTimes(2));
			expect(screen.queryByText('42')).not.toBeInTheDocument();
			expect(screen.getAllByText('—')).toHaveLength(4);
		});

		it('does not use another account’s totals or keep them after logout', async () => {
			mockFetchCollectionStats.mockResolvedValueOnce(totals);
			const page = render(DashboardPage);
			await screen.findByText('42');
			page.unmount();
			mockFetchCollectionStats.mockRejectedValue(new TypeError('Offline'));
			for (const id of [2, 1]) {
				if (id === 1) await clearOfflineUserData(1);
				mockGetAuthState.mockReturnValue({ isAuthenticated: true, user: { id } });
				const offline = render(DashboardPage);
				await screen.findByTestId('stats-error');
				expect(screen.getAllByText('—')).toHaveLength(4);
				expect(screen.queryByText('42')).not.toBeInTheDocument();
				offline.unmount();
			}
		});
	});

	it('renders empty state message', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByTestId('empty-state')).toBeInTheDocument();
		});
		expect(screen.getByText(/Deine Sammlung ist noch leer/i)).toBeInTheDocument();
		expect(screen.queryByTestId('series-progress-section')).not.toBeInTheDocument();
	});

	it('renders logout button', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.getByTestId('logout-button')).toBeInTheDocument();
	});

	it('calls performLogout and navigates on logout click', async () => {
		const { goto } = await import('$app/navigation');

		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);
		const user = userEvent.setup();

		await user.click(screen.getByTestId('logout-button'));

		expect(mockPerformLogout).toHaveBeenCalledOnce();
		expect(goto).toHaveBeenCalledWith('/login', { replace: true });
	});

	it('does not render content when user is null', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			user: null,
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.queryByTestId('welcome-header')).not.toBeInTheDocument();
		expect(screen.queryByTestId('stats-row')).not.toBeInTheDocument();
	});

	it('sets the page title', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(document.title).toBeDefined();
	});

	it('renders stats with non-zero values', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_owned: 42,
			total_duplicate: 5,
			total_wanted: 3,
			unique_series: 2,
			overall_progress_percent: 65.5,
			series_stats: []
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByText('42')).toBeInTheDocument();
		});
		expect(screen.getByText('65.5%')).toBeInTheDocument();
		expect(screen.getByText('5')).toBeInTheDocument();
		expect(screen.getByText('3')).toBeInTheDocument();
	});

	it('hides empty state when collection has entries', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_owned: 10,
			total_duplicate: 0,
			total_wanted: 0,
			unique_series: 1,
			overall_progress_percent: 5.0,
			series_stats: []
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByText('10')).toBeInTheDocument();
		});
		expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
	});

	it('does not show empty state when user has only wanted entries', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_owned: 0,
			total_duplicate: 0,
			total_wanted: 3,
			unique_series: 1,
			overall_progress_percent: 0,
			series_stats: []
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByText('3')).toBeInTheDocument();
		});
		expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
	});

	it('renders series progress bars when present', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_owned: 42,
			total_duplicate: 0,
			total_wanted: 0,
			unique_series: 1,
			overall_progress_percent: 10.0,
			series_stats: [
				{
					series_id: 1,
					series_name: 'Maddrax',
					owned_count: 42,
					duplicate_count: 0,
					total_in_series: 620
				}
			]
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-progress-section')).toBeInTheDocument();
		});
		expect(screen.getByText('Maddrax')).toBeInTheDocument();
	});

	it('renders progress for a series containing only wanted entries', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_issues: 1,
			total_owned: 0,
			total_duplicate: 0,
			total_wanted: 1,
			overall_progress_percent: 0,
			series_stats: [
				{
					series_id: 1,
					series_name: 'Maddrax',
					series_slug: 'maddrax',
					total_in_series: 1,
					owned_count: 0,
					duplicate_count: 0,
					wanted_count: 1,
					progress_percent: 0
				}
			]
		});

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByText('Maddrax')).toBeInTheDocument();
		});
		expect(screen.getByText('0 von 1 — 0.0%')).toBeInTheDocument();
		expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
	});

	it('renders quick links', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.getByTestId('quick-links')).toBeInTheDocument();
		expect(screen.getByText('Zur Sammlung')).toBeInTheDocument();
		expect(screen.getByText('Heft hinzufügen')).toBeInTheDocument();
	});

	it('renders trade suggestions and an invitation to start trading', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		render(DashboardPage);

		expect(screen.getByTestId('trade-suggestions')).toHaveTextContent(
			'Noch keine Tausch-Vorschläge verfügbar.'
		);
		expect(screen.getByTestId('trade-spotlight')).toHaveTextContent('Dein nächster Tausch');
	});

	const copy = {
		id: 55,
		issue_id: 84,
		issue_number: 2,
		series_name: 'Maddrax',
		title: 'Stadt der Verdammten',
		cover_local_path: '/example.webp'
	};
	const partner = { id: 5, display_name: 'Mira' };
	const proposal = {
		id: 18,
		role: 'responder',
		status: 'proposed',
		partner,
		my_offers: [copy],
		partner_offers: [{ ...copy, issue_number: 3 }]
	};

	it('links the most recent owned issue by issue ID and counts read novels across series', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Test' }
		});
		mockShelf.mockResolvedValueOnce({ data: [copy] });
		mockReading.fetchReadingProgress.mockResolvedValueOnce([
			readingProgress(),
			readingProgress({ series_id: 2, read_count: 3 })
		]);
		render(DashboardPage);
		expect(await screen.findByRole('link', { name: /Stadt der Verdammten/ })).toHaveAttribute(
			'href',
			'/issues/84'
		);
		expect(mockShelf).toHaveBeenCalledWith(
			{ status: 'owned', per_page: 6, sort: 'added', sort_dir: 'desc' },
			expect.any(AbortSignal)
		);
		expect(screen.getByTestId('welcome-header')).toHaveTextContent('4 gelesen');
	});
	it.each([
		[{}, 'Neuer Vorschlag', 'Maddrax 3 für Maddrax 2'],
		[
			{
				my_offers: [{ ...copy, series_name: 'Serie A' }],
				partner_offers: [{ ...copy, series_name: 'Serie B' }]
			},
			'Neuer Vorschlag',
			'Serie B 2 für Serie A 2'
		],
		[
			{ my_offers: [copy, { ...copy, issue_number: 4 }] },
			'Neuer Vorschlag',
			'Du bietest 2 und bekommst 1 Heft.'
		],
		[{ role: 'initiator' }, 'Offener Tausch', 'Maddrax 3 für Maddrax 2'],
		[{ status: 'accepted' }, 'Vereinbart', 'Versand'],
		[
			{ status: 'accepted', my_completion_confirmed_at: '2026-12-10' },
			'Vereinbart',
			'Du hast den Erhalt bestätigt'
		],
		[
			{ status: 'accepted', partner_completion_confirmed_at: '2026-12-10' },
			'Vereinbart',
			'Hast du deins schon erhalten'
		]
	] as const)('prioritises an open trade over suggestions (%o)', async (changes, label, hint) => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Test' }
		});
		mockOpenTrades.mockResolvedValueOnce({ data: [{ ...proposal, ...changes }] });
		mockFetchMatches.mockResolvedValueOnce({ data: [{ ...proposal, open_trade_id: 500 }] });
		render(DashboardPage);
		const link = screen.getByTestId('trade-spotlight');
		await waitFor(() => expect(link).toHaveAttribute('href', '/trades/18'));
		expect(link).toHaveTextContent(label);
		expect(link).toHaveTextContent(hint);
	});
	it('keeps a matched trade accessible when the shelf and the list of trades fail', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Test' }
		});
		mockOpenTrades.mockRejectedValueOnce(new Error('offline'));
		mockShelf.mockRejectedValueOnce(new Error('offline'));
		mockFetchMatches.mockResolvedValueOnce({ data: [{ ...proposal, open_trade_id: 500 }] });
		render(DashboardPage);
		await waitFor(() =>
			expect(screen.getByTestId('trade-spotlight')).toHaveAttribute('href', '/trades/500')
		);
		expect(screen.queryByTestId('member-shelf')).toBeNull();
	});
	it('renders the three best trade suggestions', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchMatches.mockResolvedValue({
			data: [
				{
					id: 1,
					partner: { id: 2, display_name: 'Mira', avatar_path: null, location: null },
					my_offers: [{ entry_id: 10 }],
					partner_offers: [{ entry_id: 20 }, { entry_id: 21 }],
					match_score: 75
				}
			],
			page: 1,
			per_page: 3,
			total: 1
		});

		render(DashboardPage);

		await waitFor(() => expect(screen.getByText('Mira')).toBeInTheDocument());
		expect(screen.getByText('1 ↔ 2 Hefte · 75%')).toBeInTheDocument();
		expect(mockFetchMatches).toHaveBeenCalledWith({ per_page: 3 }, expect.any(AbortSignal));
	});

	it('keeps the dashboard usable when trade suggestions cannot be loaded', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchMatches.mockRejectedValueOnce(new Error('Matching offline'));

		render(DashboardPage);

		await waitFor(() =>
			expect(screen.getByTestId('trade-suggestions')).toHaveTextContent(
				'Noch keine Tausch-Vorschläge verfügbar.'
			)
		);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('welcomes visitors without redirecting or loading personal data', async () => {
		const { goto } = await import('$app/navigation');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: false });
		render(DashboardPage);
		expect(screen.getByTestId('public-home')).toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
		expect(mockFetchCollectionStats).not.toHaveBeenCalled();
		expect(mockFetchMatches).not.toHaveBeenCalled();
		expect(mockReading.fetchReadingProgress).not.toHaveBeenCalled();
	});
	describe('after Google or GitHub', () => {
		const session = new SvelteMap([['loading', true]]);

		beforeEach(() => {
			sessionStorage.clear();
			session.set('loading', true);
			mockGetAuthState.mockReturnValue({
				user: { id: 1, display_name: 'Collector' },
				get isLoading() {
					return session.get('loading');
				},
				get isAuthenticated() {
					return !session.get('loading');
				}
			});
		});
		afterEach(() => window.history.replaceState({}, '', '/'));

		it.each(['success', 'registered'])(
			'returns to the requested page once the session is confirmed (%s)',
			async (outcome) => {
				const { goto } = await import('$app/navigation');
				window.history.replaceState({}, '', `/?oauth=${outcome}`);
				rememberOAuthReturn('/trades/5');
				render(DashboardPage);
				await tick();
				// The store still needs the address to release a device that was signed out.
				expect(goto).not.toHaveBeenCalled();

				session.set('loading', false);
				await waitFor(() =>
					expect(vi.mocked(goto).mock.calls).toEqual([['/trades/5', { replace: true }]])
				);
				expect(takeOAuthReturn()).toBeNull();
			}
		);

		it.each([
			['/?oauth=success', null],
			['/', '/trades/5']
		])('stays here without a target or without a new sign-in (%s)', async (address, target) => {
			const { goto } = await import('$app/navigation');
			window.history.replaceState({}, '', address);
			rememberOAuthReturn(target);
			session.set('loading', false);
			render(DashboardPage);
			await tick();
			expect(goto).not.toHaveBeenCalled();
		});
	});

	it('shows stats error instead of empty state when stats fetch fails', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		mockFetchCollectionStats.mockRejectedValue(new Error('Network error'));

		render(DashboardPage);

		await waitFor(() => {
			expect(screen.getByTestId('stats-error')).toBeInTheDocument();
		});
		expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
	});

	it('shows reading progress separately for read and collected series only', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Collector' },
			isLoading: false
		});
		mockFetchCollectionStats.mockResolvedValue({
			total_owned: 1,
			total_duplicate: 0,
			total_wanted: 0,
			unique_series: 1,
			overall_progress_percent: 50,
			series_stats: [
				{
					series_id: 2,
					series_name: 'Collected',
					owned_count: 1,
					total_in_series: 2,
					progress_percent: 50,
					duplicate_count: 0
				}
			]
		});
		mockReading.fetchReadingProgress.mockResolvedValue([
			readingProgress({ series_id: 1, series_name: 'Borrowed' }),
			readingProgress({
				series_id: 2,
				series_name: 'Collected',
				read_count: 0,
				progress_percent: 0
			}),
			readingProgress({
				series_id: 3,
				series_name: 'Untouched',
				read_count: 0,
				progress_percent: 0
			})
		]);
		render(DashboardPage);

		await waitFor(() => expect(screen.getAllByTestId('reading-progress-bar')).toHaveLength(2));
		expect(screen.getByRole('progressbar', { name: /Lesefortschritt Borrowed/ })).toHaveAttribute(
			'aria-valuenow',
			'25'
		);
		expect(
			screen.getByRole('progressbar', { name: /Lesefortschritt Collected: 0 von 4/ })
		).toBeInTheDocument();
		expect(screen.getByTestId('series-progress-section')).toHaveTextContent('1 von 2');
		expect(screen.queryByText('Untouched')).not.toBeInTheDocument();
	});

	it('keeps collection statistics when the reading progress fails to load', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Collector' },
			isLoading: false
		});
		mockReading.fetchReadingProgress.mockRejectedValue(new Error('offline'));
		render(DashboardPage);

		expect(await screen.findByTestId('reading-progress-section')).toHaveTextContent(
			'Der Lesefortschritt konnte nicht geladen werden.'
		);
		expect(screen.queryByTestId('stats-error')).not.toBeInTheDocument();
	});
});
