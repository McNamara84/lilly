import { fromStore, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import TradeDetailPage from '../src/routes/trades/[id]/+page.svelte';
import { stubDialogs } from './fixtures/dialog';
import { noRatings } from './fixtures/ratings';
import { secondSkulls } from './fixtures/editions';
import { entry as onlyEditionEntry } from './fixtures/offline';

const mockPage = writable({ params: { id: '8' } });
const pageState = fromStore(mockPage);
const mocks = vi.hoisted(() => ({
	getAuthState: vi.fn(),
	fetchTrade: vi.fn(),
	acceptTrade: vi.fn(),
	cancelTrade: vi.fn(),
	completeTrade: vi.fn(),
	rateTrade: vi.fn(),
	withdrawTradeRating: vi.fn(),
	reportReceivedRating: vi.fn(),
	fetchMessages: vi.fn(),
	markThreadRead: vi.fn(),
	sendMessage: vi.fn(),
	goto: vi.fn()
}));

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));
vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => mocks.goto(...args) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mocks.getAuthState() }));
vi.mock('#lib/api/trades.js', () => ({
	fetchTrade: (...args: unknown[]) => mocks.fetchTrade(...args),
	acceptTrade: (...args: unknown[]) => mocks.acceptTrade(...args),
	cancelTrade: (...args: unknown[]) => mocks.cancelTrade(...args),
	completeTrade: (...args: unknown[]) => mocks.completeTrade(...args),
	rateTrade: (...args: unknown[]) => mocks.rateTrade(...args),
	withdrawTradeRating: (...args: unknown[]) => mocks.withdrawTradeRating(...args)
}));
vi.mock('#lib/api/reports.js', async (original) => ({
	...(await original<typeof import('#lib/api/reports.js')>()),
	reportReceivedRating: mocks.reportReceivedRating
}));
vi.mock('#lib/api/messages.js', () => ({
	fetchMessages: (...args: unknown[]) => mocks.fetchMessages(...args),
	markThreadRead: (...args: unknown[]) => mocks.markThreadRead(...args),
	sendMessage: (...args: unknown[]) => mocks.sendMessage(...args)
}));

const item = {
	entry_id: 10,
	wanted_entry_id: 20,
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 1,
	edition: onlyEditionEntry.edition!,
	edition_specified: true,
	wanted_edition_specified: true,
	condition_grade: 'Z2' as const
};

const proposedTrade = {
	id: 8,
	match_id: 5,
	status: 'proposed' as const,
	role: 'responder' as const,
	partner: { id: 2, display_name: 'Mira', avatar_path: null, location: null },
	partner_rating_summary: noRatings,
	my_rating: null,
	received_rating: null,
	my_rating_removed: false,
	received_rating_report: null,
	my_offers: [item],
	partner_offers: [{ ...item, entry_id: 11, issue_id: 7, issue_number: 7, title: 'Die Gruft' }],
	thread_id: 12,
	cancellation_reason: null,
	proposed_at: '2026-08-10T08:00:00',
	accepted_at: null,
	cancelled_at: null,
	completed_at: null,
	my_completion_confirmed_at: null,
	partner_completion_confirmed_at: null,
	updated_at: '2026-08-10T08:00:00Z'
};

const acceptedTrade = {
	...proposedTrade,
	status: 'accepted' as const,
	accepted_at: '2026-08-10T09:00:00Z'
};

function authState() {
	return {
		isAuthenticated: true,
		isLoading: false,
		user: {
			id: 1,
			email: 'collector@example.com',
			display_name: 'Sammler',
			email_verified: true,
			role: 'user' as const
		}
	};
}

describe('Trade detail page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set({ params: { id: '8' } });
		mocks.getAuthState.mockReturnValue(authState());
		mocks.fetchTrade.mockResolvedValue({ ...proposedTrade });
		mocks.acceptTrade.mockResolvedValue({
			...acceptedTrade
		});
		mocks.cancelTrade.mockResolvedValue(undefined);
		mocks.completeTrade.mockResolvedValue({
			...acceptedTrade,
			my_completion_confirmed_at: '2026-08-11T08:00:00Z'
		});
		mocks.fetchMessages.mockResolvedValue({ data: [], next_before_id: null });
		mocks.markThreadRead.mockResolvedValue(undefined);
	});

	it('renders the immutable proposal snapshot and message thread', async () => {
		mocks.fetchTrade.mockResolvedValue({
			...proposedTrade,
			my_offers: [{ ...item, edition: secondSkulls.edition! }]
		});
		const view = render(TradeDetailPage);

		await waitFor(() => expect(screen.getByText('Tausch mit Mira')).toBeInTheDocument());
		expect(mocks.fetchTrade).toHaveBeenCalledWith(8);
		expect(screen.getByText('Maddrax #42: Dunkle Zukunft · Z2 · 2. Auflage')).toBeInTheDocument();
		expect(screen.getByText('Maddrax #7: Die Gruft · Z2')).toBeInTheDocument();
		expect(screen.getByTestId('message-thread')).toBeInTheDocument();
		expect(screen.getByText('Vorgeschlagen am 10.8.2026, 10:00:00')).toBeInTheDocument();
		view.unmount();
	});

	it('records the first completion confirmation and waits for the partner', async () => {
		mocks.fetchTrade.mockResolvedValueOnce(acceptedTrade);
		const view = render(TradeDetailPage);
		const user = userEvent.setup();

		await user.click(await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' }));

		await waitFor(() => expect(mocks.completeTrade).toHaveBeenCalledWith(8));
		expect(screen.getByTestId('completion-waiting')).toHaveTextContent(
			'Warten auf die Bestätigung der anderen Seite.'
		);
		expect(
			screen.queryByRole('button', { name: 'Tausch als erhalten bestätigen' })
		).not.toBeInTheDocument();
		view.unmount();
	});

	it('shows the atomic completion after the second confirmation', async () => {
		mocks.fetchTrade.mockResolvedValueOnce({
			...acceptedTrade,
			partner_completion_confirmed_at: '2026-08-11T08:00:00Z'
		});
		mocks.completeTrade.mockResolvedValueOnce({
			...acceptedTrade,
			status: 'completed',
			completed_at: '2026-12-26T11:38:00',
			my_completion_confirmed_at: '2026-12-26T11:38:00',
			partner_completion_confirmed_at: '2026-12-25T23:15:00'
		});
		const completed = render(TradeDetailPage);
		const user = userEvent.setup();

		await user.click(await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' }));

		expect(await screen.findByText('Abgeschlossen')).toBeInTheDocument();
		expect(mocks.completeTrade).toHaveBeenCalledWith(8);
		expect(screen.getByTestId('completion-finished')).toHaveTextContent(
			'Abgeschlossen am 26.12.2026, 12:38:00.'
		);
		expect(screen.getByText('Deine Bestätigung: 26.12.2026, 12:38:00')).toBeInTheDocument();
		expect(screen.getByText('Bestätigung von Mira: 26.12.2026, 00:15:00')).toBeInTheDocument();
		completed.unmount();
	});

	it('reports typed and fallback completion errors', async () => {
		mocks.fetchTrade.mockResolvedValue(acceptedTrade);
		mocks.completeTrade.mockRejectedValueOnce(new Error('Sammlung wurde verändert'));
		const typed = render(TradeDetailPage);
		const typedUser = userEvent.setup();
		await typedUser.click(
			await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' })
		);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Sammlung wurde verändert')
		);
		typed.unmount();

		mocks.completeTrade.mockRejectedValueOnce('offline');
		const fallback = render(TradeDetailPage);
		const fallbackUser = userEvent.setup();
		await fallbackUser.click(
			await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' })
		);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Tauschabschluss konnte nicht bestätigt werden.'
			)
		);
		fallback.unmount();
	});

	it('allows only the responder to accept and updates the status', async () => {
		const view = render(TradeDetailPage);
		const user = userEvent.setup();
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Tausch annehmen' })).toBeInTheDocument()
		);

		await user.click(screen.getByRole('button', { name: 'Tausch annehmen' }));

		await waitFor(() => expect(mocks.acceptTrade).toHaveBeenCalledWith(8));
		expect(screen.getByText('Aktiv')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Tausch annehmen' })).not.toBeInTheDocument();
		view.unmount();
	});

	it('cancels an open trade and retains the conversation', async () => {
		const view = render(TradeDetailPage);
		const user = userEvent.setup();
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Tausch abbrechen' })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('button', { name: 'Tausch abbrechen' }));

		await waitFor(() => expect(mocks.cancelTrade).toHaveBeenCalledWith(8));
		expect(screen.getByText('Abgebrochen')).toBeInTheDocument();
		expect(screen.getByTestId('message-thread')).toBeInTheDocument();
		view.unmount();
	});

	it('reports action, load and invalid-ID errors', async () => {
		mocks.acceptTrade.mockRejectedValueOnce(new Error('Bereits reserviert'));
		const actionFailure = render(TradeDetailPage);
		const user = userEvent.setup();
		await screen.findByRole('button', { name: 'Tausch annehmen' });
		await user.click(screen.getByRole('button', { name: 'Tausch annehmen' }));
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Bereits reserviert'));
		actionFailure.unmount();

		mocks.fetchTrade.mockRejectedValueOnce('offline');
		const loadFailure = render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Tausch konnte nicht geladen werden.')
		);
		loadFailure.unmount();

		mockPage.set({ params: { id: 'invalid' } });
		render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Ungültige Tausch-ID.')
		);
	});

	it('redirects anonymous users and rejects zero as an id', async () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		const anonymous = render(TradeDetailPage);
		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login'));
		expect(mocks.fetchTrade).not.toHaveBeenCalled();
		anonymous.unmount();

		mocks.getAuthState.mockReturnValue(authState());
		mockPage.set({ params: { id: '0' } });
		const invalid = render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Ungültige Tausch-ID.')
		);
		expect(mocks.fetchTrade).not.toHaveBeenCalled();
		invalid.unmount();
	});

	it('waits for authentication initialization before loading or redirecting', () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });
		const view = render(TradeDetailPage);

		expect(screen.getByText('Tausch wird geladen …')).toBeInTheDocument();
		expect(mocks.fetchTrade).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		view.unmount();
	});

	it('shows its loading state and a typed load failure', async () => {
		mocks.fetchTrade.mockReturnValueOnce(new Promise(() => {}));
		const pending = render(TradeDetailPage);
		expect(screen.getByText('Tausch wird geladen …')).toBeInTheDocument();
		pending.unmount();

		mocks.fetchTrade.mockRejectedValueOnce(new Error('Tausch nicht verfügbar'));
		const failed = render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Tausch nicht verfügbar')
		);
		failed.unmount();
	});

	it('uses fallback action errors for accept and cancel', async () => {
		mocks.acceptTrade.mockRejectedValueOnce('offline');
		const acceptFailure = render(TradeDetailPage);
		const acceptUser = userEvent.setup();
		await acceptUser.click(await screen.findByRole('button', { name: 'Tausch annehmen' }));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Tausch konnte nicht angenommen werden.')
		);
		acceptFailure.unmount();

		mocks.cancelTrade.mockRejectedValueOnce('offline');
		const cancelFailure = render(TradeDetailPage);
		const cancelUser = userEvent.setup();
		await cancelUser.click(await screen.findByRole('button', { name: 'Tausch abbrechen' }));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Tausch konnte nicht abgebrochen werden.')
		);
		cancelFailure.unmount();
	});

	it('shows a typed cancel error', async () => {
		mocks.cancelTrade.mockRejectedValueOnce(new Error('Abbruch gesperrt'));
		const view = render(TradeDetailPage);
		const user = userEvent.setup();
		await user.click(await screen.findByRole('button', { name: 'Tausch abbrechen' }));

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Abbruch gesperrt'));
		view.unmount();
	});

	it('hides responder-only actions from initiators and closed trades', async () => {
		mocks.fetchTrade.mockResolvedValueOnce({ ...proposedTrade, role: 'initiator' });
		const initiator = render(TradeDetailPage);
		await waitFor(() => expect(screen.getByText('Vorgeschlagen')).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: 'Tausch annehmen' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Tausch abbrechen' })).toBeInTheDocument();
		initiator.unmount();

		mocks.fetchTrade.mockResolvedValueOnce({ ...proposedTrade, status: 'completed' });
		const completed = render(TradeDetailPage);
		await waitFor(() => expect(screen.getByText('Abgeschlossen')).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: 'Tausch annehmen' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Tausch abbrechen' })).not.toBeInTheDocument();
		completed.unmount();
	});
});

describe('Trade partner rating', () => {
	const completedTrade = {
		...acceptedTrade,
		status: 'completed' as const,
		completed_at: '2026-08-12T08:00:00Z'
	};
	const rating = { reliability: 4, condition_accuracy: 5, updated_at: '2026-08-12T09:00:00Z' };

	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set({ params: { id: '8' } });
		mocks.getAuthState.mockReturnValue(authState());
		mocks.fetchTrade.mockResolvedValue(completedTrade);
		mocks.fetchMessages.mockResolvedValue({ data: [], next_before_id: null });
		mocks.markThreadRead.mockResolvedValue(undefined);
		mocks.withdrawTradeRating.mockResolvedValue(undefined);
	});

	it.each(['proposed', 'accepted', 'cancelled'])(
		'offers no rating while the trade is %s',
		async (status) => {
			mocks.fetchTrade.mockResolvedValue({ ...completedTrade, status });
			render(TradeDetailPage);

			await screen.findByText('Tausch mit Mira');
			expect(screen.queryByTestId('trade-rating')).not.toBeInTheDocument();
		}
	);

	it('stores both scores, updates the averages and allows a withdrawal', async () => {
		mocks.rateTrade.mockResolvedValue({
			...completedTrade,
			my_rating: rating,
			partner_rating_summary: { count: 1, reliability_average: 4, condition_accuracy_average: 5 }
		});
		render(TradeDetailPage);
		const user = userEvent.setup();

		expect(await screen.findByTestId('rating-summary')).toHaveTextContent(
			'Noch keine Tauschbewertungen'
		);
		const reliability = screen.getByRole('group', { name: 'Zuverlässigkeit' });
		await user.click(within(reliability).getByRole('radio', { name: '4 – Gut' }));
		await user.click(screen.getByTestId('save-rating'));
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte wähle für beide Fragen einen Wert.');
		expect(mocks.rateTrade).not.toHaveBeenCalled();

		await user.click(screen.getByTestId('condition_accuracy-5'));
		await user.click(screen.getByTestId('save-rating'));
		await waitFor(() =>
			expect(screen.getByTestId('rating-message')).toHaveTextContent('Bewertung gespeichert.')
		);
		expect(mocks.rateTrade).toHaveBeenCalledWith(8, { reliability: 4, condition_accuracy: 5 });
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getByTestId('rating-summary')).toHaveTextContent(
			'Zuverlässigkeit 4,0 von 5 · Zustandsangaben 5,0 von 5 (1 Bewertung)'
		);
		expect(screen.getByTestId('save-rating')).toHaveTextContent('Bewertung ändern');

		await user.click(screen.getByTestId('withdraw-rating'));
		await waitFor(() =>
			expect(screen.getByTestId('rating-message')).toHaveTextContent('Bewertung zurückgezogen.')
		);
		expect(mocks.withdrawTradeRating).toHaveBeenCalledWith(8);
		expect(screen.getByTestId('rating-summary')).toHaveTextContent('Noch keine Tauschbewertungen');
		expect(screen.getByTestId('reliability-4')).not.toBeChecked();
		expect(screen.queryByTestId('withdraw-rating')).not.toBeInTheDocument();
	});

	it('confirms a withdrawal even if the new averages cannot be loaded', async () => {
		mocks.fetchTrade
			.mockResolvedValueOnce({ ...completedTrade, my_rating: rating })
			.mockRejectedValueOnce(new Error('Netzwerkfehler'));
		render(TradeDetailPage);

		await userEvent.click(await screen.findByTestId('withdraw-rating'));
		await waitFor(() =>
			expect(screen.getByTestId('rating-message')).toHaveTextContent('Bewertung zurückgezogen.')
		);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.queryByTestId('withdraw-rating')).not.toBeInTheDocument();
	});

	it('shows the received rating and preselects the own one', async () => {
		mocks.fetchTrade.mockResolvedValue({
			...completedTrade,
			my_rating: rating,
			received_rating: { ...rating, reliability: 2 }
		});
		render(TradeDetailPage);

		expect(await screen.findByTestId('received-rating')).toHaveTextContent(
			'Mira hat dich bewertet: Zuverlässigkeit 2 von 5, Zustandsangaben 5 von 5.'
		);
		expect(screen.getByTestId('reliability-4')).toBeChecked();
		expect(screen.getByTestId('condition_accuracy-5')).toBeChecked();
	});

	it('explains why a deleted account can no longer be rated', async () => {
		mocks.fetchTrade.mockResolvedValue({
			...completedTrade,
			partner: { ...completedTrade.partner, id: null, display_name: 'Gelöschtes Konto' },
			received_rating: rating
		});
		render(TradeDetailPage);

		expect(await screen.findByTestId('rating-unavailable')).toHaveTextContent('wurde gelöscht');
		expect(screen.getByTestId('received-rating')).toHaveTextContent('Gelöschtes Konto');
		expect(screen.queryByTestId('save-rating')).not.toBeInTheDocument();
		expect(screen.queryByTestId('rating-summary')).not.toBeInTheDocument();
	});

	it.each([
		[new Error('Only completed trades can be rated'), 'Only completed trades can be rated'],
		['untyped failure', 'Bewertung konnte nicht zurückgezogen werden.']
	])('reports a failed change and keeps the rating (%s)', async (cause, expected) => {
		mocks.fetchTrade.mockResolvedValue({ ...completedTrade, my_rating: rating });
		mocks.withdrawTradeRating.mockRejectedValue(cause);
		render(TradeDetailPage);

		await userEvent.click(await screen.findByTestId('withdraw-rating'));
		expect(await screen.findByRole('alert')).toHaveTextContent(expected);
		expect(screen.getByTestId('withdraw-rating')).toBeEnabled();
		expect(screen.getByTestId('reliability-4')).toBeChecked();
	});

	it('reports the received rating and shows that it is being checked', async () => {
		stubDialogs();
		const rated = { ...completedTrade, received_rating: rating };
		mocks.fetchTrade.mockResolvedValue(rated);
		mocks.reportReceivedRating.mockResolvedValue({ ...rated, received_rating_report: 'open' });
		render(TradeDetailPage);

		const trigger = await screen.findByRole('button', { name: 'Bewertung melden' });
		await userEvent.click(trigger);
		const dialog = within(screen.getByRole('dialog', { name: 'Bewertung melden' }));
		expect(dialog.getByText(/schlechte, aber ehrliche Bewertung/)).toBeInTheDocument();
		await userEvent.click(dialog.getByTestId('report-cancel'));
		await waitFor(() => expect(trigger).toHaveFocus());

		await userEvent.click(trigger);
		await userEvent.click(screen.getByLabelText('Wurde als Druckmittel benutzt'));
		await userEvent.click(screen.getByTestId('report-submit'));
		expect(mocks.reportReceivedRating).toHaveBeenCalledExactlyOnceWith(8, 'pressure', null);
		await userEvent.click(await screen.findByTestId('report-close'));
		await waitFor(() => expect(screen.getByTestId('report-state')).toHaveFocus());
		expect(screen.getByTestId('report-state')).toHaveTextContent('Die Administration prüft sie.');
		expect(screen.queryByTestId('report-rating')).not.toBeInTheDocument();
	});

	it.each([
		['removed', null, 'hat die Bewertung nach deiner Meldung entfernt', false],
		['dismissed', rating, 'Die Bewertung bleibt bestehen.', true],
		['dismissed', null, 'Die Bewertung wurde zurückgezogen.', false]
	])(
		'explains the outcome "%s" of a report',
		async (received_rating_report, received_rating, text, canReport) => {
			mocks.fetchTrade.mockResolvedValue({
				...completedTrade,
				received_rating,
				received_rating_report
			});
			render(TradeDetailPage);
			expect(await screen.findByTestId('report-state')).toHaveTextContent(text);
			expect(screen.queryAllByTestId('report-rating')).toHaveLength(canReport ? 1 : 0);
		}
	);

	it('explains that a removed rating cannot be given again', async () => {
		mocks.fetchTrade.mockResolvedValue({ ...completedTrade, my_rating: rating });
		mocks.rateTrade.mockRejectedValue(
			Object.assign(new Error('Rating removed'), { code: 'trade_rating_removed' })
		);
		render(TradeDetailPage);

		await userEvent.click(await screen.findByTestId('save-rating'));
		await waitFor(() => expect(screen.getByTestId('own-rating-removed')).toHaveFocus());
		expect(screen.getByTestId('own-rating-removed')).toHaveTextContent(
			'kannst du keine neue Bewertung abgeben'
		);
		expect(screen.queryByTestId('save-rating')).not.toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});
