import { fromStore, writable } from 'svelte/store';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, UserError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import TradeDetailPage from '../src/routes/trades/[id]/+page.svelte';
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
			partner: { ...proposedTrade.partner, location: 'Hannover' },
			my_offers: [{ ...item, edition: secondSkulls.edition! }]
		});
		const view = render(TradeDetailPage);

		await waitFor(() => expect(screen.getByText('Tausch mit Mira')).toBeInTheDocument());
		expect(mocks.fetchTrade).toHaveBeenCalledWith(8);
		expect(screen.getByText('Hannover')).toBeInTheDocument();
		const items = screen.getAllByRole('listitem');
		expect(items[0]).toHaveTextContent('Maddrax #42: Dunkle Zukunft · Z2 · 2. Auflage');
		expect(items[1]).toHaveTextContent('Maddrax #7: Die Gruft · Z2');
		expect(screen.getByRole('link', { name: 'Maddrax #42: Dunkle Zukunft' })).toHaveAttribute(
			'href',
			'/issues/42'
		);
		expect(screen.getByRole('link', { name: 'Maddrax #7: Die Gruft' })).toHaveAttribute(
			'href',
			'/issues/7'
		);
		expect(screen.getByTestId('message-thread')).toBeInTheDocument();
		expect(screen.getByText('Vorgeschlagen am 10.8.2026, 10:00:00')).toBeInTheDocument();
		view.unmount();
	});

	it('records the first completion confirmation and waits for the partner', async () => {
		mocks.fetchTrade.mockResolvedValueOnce(acceptedTrade);
		const view = render(TradeDetailPage);
		const user = userEvent.setup();

		await user.click(await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' }));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() => expect(mocks.completeTrade).toHaveBeenCalledWith(8));
		expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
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
		await user.click(screen.getByTestId('confirm-button'));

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
		mocks.completeTrade.mockRejectedValueOnce(new UserError('Sammlung wurde verändert'));
		const typed = render(TradeDetailPage);
		const typedUser = userEvent.setup();
		await typedUser.click(
			await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' })
		);
		await typedUser.click(screen.getByTestId('confirm-button'));
		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent('Sammlung wurde verändert')
		);
		typed.unmount();

		mocks.completeTrade.mockRejectedValueOnce('offline');
		const fallback = render(TradeDetailPage);
		const fallbackUser = userEvent.setup();
		await fallbackUser.click(
			await screen.findByRole('button', { name: 'Tausch als erhalten bestätigen' })
		);
		await fallbackUser.click(screen.getByTestId('confirm-button'));
		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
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
		await user.click(screen.getByTestId('cancel-trade-button'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() => expect(mocks.cancelTrade).toHaveBeenCalledWith(8));
		expect(screen.getByText('Abgebrochen')).toBeInTheDocument();
		expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
		// The button that opened the question is gone.
		await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
		expect(screen.getByTestId('message-thread')).toBeInTheDocument();
		view.unmount();
	});

	it('reports action, load and invalid-ID errors', async () => {
		mocks.acceptTrade.mockRejectedValueOnce(new UserError('Bereits reserviert'));
		const actionFailure = render(TradeDetailPage);
		const user = userEvent.setup();
		await screen.findByRole('button', { name: 'Tausch annehmen' });
		await user.click(screen.getByRole('button', { name: 'Tausch annehmen' }));
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Bereits reserviert'));
		actionFailure.unmount();

		mocks.fetchTrade.mockRejectedValueOnce('offline');
		const loadFailure = render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Der Tausch konnte nicht geladen werden.')
		);
		await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Tausch mit Mira');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		loadFailure.unmount();
	});

	it.each(['8', 'invalid', '4294967296'])('explains that there is no trade "%s"', async (id) => {
		mocks.fetchTrade.mockRejectedValue(new ApiError(404, { code: 'not_found' }));
		mockPage.set({ params: { id } });
		render(TradeDetailPage);
		expect(await screen.findByTestId('trade-not-found')).toHaveTextContent(
			'Diesen Tausch gibt es nicht, oder du bist nicht daran beteiligt.'
		);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Tausch nicht gefunden');
		expect(document.title).toBe('Tausch nicht gefunden – LILLY');
		expect(screen.queryByTestId('message-thread')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
		expect(mocks.fetchTrade).toHaveBeenCalledTimes(id === '8' ? 1 : 0);
	});

	it('does not keep a trade on the page of another one', async () => {
		render(TradeDetailPage);
		await screen.findByRole('heading', { name: 'Tausch mit Mira' });
		const late = Promise.withResolvers<unknown>();
		mocks.fetchTrade
			.mockReturnValueOnce(late.promise)
			.mockRejectedValueOnce(new ApiError(404, { code: 'not_found' }));
		mockPage.set({ params: { id: '9' } });
		expect(await screen.findByText('Tausch wird geladen …')).toBeInTheDocument();
		mockPage.set({ params: { id: '10' } });
		await screen.findByTestId('trade-not-found');

		late.resolve({ ...proposedTrade, id: 9 });
		await late.promise;
		await Promise.resolve();
		expect(screen.getByTestId('trade-not-found')).toBeInTheDocument();
	});

	it('ignores a late failure of the trade that was left', async () => {
		const late = Promise.withResolvers<unknown>();
		mocks.fetchTrade
			.mockReturnValueOnce(late.promise)
			.mockResolvedValueOnce({ ...proposedTrade, id: 9 });
		render(TradeDetailPage);
		await waitFor(() => expect(mocks.fetchTrade).toHaveBeenCalledWith(8));
		mockPage.set({ params: { id: '9' } });
		await screen.findByRole('heading', { name: 'Tausch mit Mira' });

		late.reject(new ApiError(404, { code: 'not_found' }));
		await late.promise.catch(() => undefined);
		await tick();
		expect(screen.getByRole('heading', { name: 'Tausch mit Mira' })).toBeInTheDocument();
		expect(screen.queryByTestId('trade-not-found')).not.toBeInTheDocument();
	});

	it('redirects anonymous users and rejects zero as an id', async () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		window.history.replaceState({}, '', '/trades/5');
		const anonymous = render(TradeDetailPage);
		await waitFor(() =>
			expect(mocks.goto).toHaveBeenCalledWith('/login?return_to=%2Ftrades%2F5', { replace: true })
		);
		window.history.replaceState({}, '', '/');
		expect(mocks.fetchTrade).not.toHaveBeenCalled();
		anonymous.unmount();

		mocks.getAuthState.mockReturnValue(authState());
		mockPage.set({ params: { id: '0' } });
		const invalid = render(TradeDetailPage);
		expect(await screen.findByTestId('trade-not-found')).toBeInTheDocument();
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

		mocks.fetchTrade.mockRejectedValueOnce(new ApiError(500, { code: 'internal_error' }));
		const failed = render(TradeDetailPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tausch konnte nicht geladen werden. Bitte versuche es in ein paar Minuten erneut.'
			)
		);
		failed.unmount();
	});

	it('uses fallback action errors for accept and cancel', async () => {
		mocks.acceptTrade.mockRejectedValueOnce('offline');
		const acceptFailure = render(TradeDetailPage);
		const acceptUser = userEvent.setup();
		await acceptUser.click(await screen.findByRole('button', { name: 'Tausch annehmen' }));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tausch konnte nicht angenommen werden.'
			)
		);
		acceptFailure.unmount();

		mocks.cancelTrade.mockRejectedValueOnce('offline');
		const cancelFailure = render(TradeDetailPage);
		const cancelUser = userEvent.setup();
		await cancelUser.click(await screen.findByTestId('cancel-trade-button'));
		await cancelUser.click(screen.getByTestId('confirm-button'));
		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
			)
		);
		cancelFailure.unmount();
	});

	it('shows a typed cancel error', async () => {
		mocks.cancelTrade.mockRejectedValueOnce(new UserError('Abbruch gesperrt'));
		const view = render(TradeDetailPage);
		const user = userEvent.setup();
		await user.click(await screen.findByTestId('cancel-trade-button'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent('Abbruch gesperrt')
		);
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

describe('Questions before a trade changes for good', () => {
	const confirmedByMira = {
		...acceptedTrade,
		partner_completion_confirmed_at: '2026-08-11T08:00:00Z'
	};
	const failure = (code: string) => Object.assign(new Error('English server text'), { code });

	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set({ params: { id: '8' } });
		mocks.getAuthState.mockReturnValue(authState());
		mocks.fetchMessages.mockResolvedValue({ data: [], next_before_id: null });
		mocks.markThreadRead.mockResolvedValue(undefined);
	});

	async function open(trade: object, testid: string) {
		mocks.fetchTrade.mockReset();
		mocks.fetchTrade.mockResolvedValueOnce(trade);
		render(TradeDetailPage);
		const user = userEvent.setup();
		await user.click(await screen.findByTestId(testid));
		return user;
	}

	it.each([
		[
			'the first confirmation',
			acceptedTrade,
			'complete-trade-button',
			'Erhalt bestätigen?',
			'Das lässt sich nicht zurücknehmen. Danach kann keine Seite den Tausch mehr abbrechen. Sobald auch Mira bestätigt hat, ändern sich beide Sammlungen. Deine abgegebenen Exemplare werden dann samt Notizen und Fotos entfernt.',
			['Abbrechen', 'Erhalt bestätigen']
		],
		[
			'the second confirmation',
			confirmedByMira,
			'complete-trade-button',
			'Erhalt bestätigen?',
			'Das lässt sich nicht zurücknehmen. Mira hat schon bestätigt, deshalb ändern sich jetzt beide Sammlungen. Deine abgegebenen Exemplare werden samt Notizen und Fotos entfernt.',
			['Abbrechen', 'Erhalt bestätigen']
		],
		[
			'cancelling a proposal',
			proposedTrade,
			'cancel-trade-button',
			'Tausch abbrechen?',
			'Der Tausch endet für euch beide, und ihr könnt euch dazu nicht mehr schreiben. Eure Sammlungen bleiben unverändert.',
			['Tausch behalten', 'Tausch abbrechen']
		],
		[
			'cancelling an accepted trade',
			acceptedTrade,
			'cancel-trade-button',
			'Tausch abbrechen?',
			'Der Tausch endet für euch beide, und ihr könnt euch dazu nicht mehr schreiben. Eure Sammlungen bleiben unverändert. Falls schon Hefte unterwegs sind, sprecht euch vorher ab.',
			['Tausch behalten', 'Tausch abbrechen']
		]
	])(
		'explains %s and does nothing without a yes',
		async (_, trade, testid, heading, text, labels) => {
			const user = await open(trade, testid);

			const dialog = screen.getByRole('alertdialog', { name: heading });
			expect(dialog).toHaveAccessibleDescription(text);
			expect(
				within(dialog)
					.getAllByRole('button')
					.map((button) => button.textContent?.trim())
			).toEqual(labels);

			await user.click(screen.getByTestId('cancel-button'));
			await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
			expect(mocks.cancelTrade).not.toHaveBeenCalled();
			expect(mocks.completeTrade).not.toHaveBeenCalled();
		}
	);

	it.each([
		['the member', { ...acceptedTrade, my_completion_confirmed_at: '2026-08-11T08:00:00Z' }],
		['the partner', confirmedByMira]
	])('offers no cancellation after %s confirmed the receipt', async (_, trade) => {
		mocks.fetchTrade.mockResolvedValue({ ...trade, id: 17 });
		render(TradeDetailPage);

		expect(await screen.findByTestId('trade-locked-hint')).toHaveTextContent(
			'Der Erhalt ist schon bestätigt, deshalb lässt sich der Tausch nicht mehr abbrechen. Kommt ihr nicht weiter, schreib über „Feedback“ an die Administration und nenne Tausch Nr. 17.'
		);
		expect(screen.queryByTestId('cancel-trade-button')).not.toBeInTheDocument();
	});

	it.each([
		['cancelling', 'cancel-trade-button'],
		['confirming the receipt', 'complete-trade-button']
	])('does not ask about %s on the next trade', async (_, testid) => {
		await open(acceptedTrade, testid);
		expect(screen.getByRole('alertdialog')).toBeInTheDocument();

		mocks.fetchTrade.mockResolvedValueOnce({ ...acceptedTrade, id: 9 });
		mockPage.set({ params: { id: '9' } });
		await waitFor(() => expect(mocks.fetchTrade).toHaveBeenLastCalledWith(9));
		expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
	});

	it('shows no such hint for other trades', async () => {
		mocks.fetchTrade.mockResolvedValue({ ...confirmedByMira, status: 'completed' });
		render(TradeDetailPage);

		await screen.findByText('Abgeschlossen');
		expect(screen.queryByTestId('trade-locked-hint')).not.toBeInTheDocument();
		expect(screen.queryByTestId('trade-ended-by-admin')).not.toBeInTheDocument();
	});

	it('explains what a trade ended by an administrator leaves to do', async () => {
		mocks.fetchTrade.mockResolvedValue({
			...confirmedByMira,
			status: 'cancelled',
			cancellation_reason: 'cancelled_by_admin'
		});
		render(TradeDetailPage);

		expect(await screen.findByTestId('trade-ended-by-admin')).toHaveTextContent(
			'Die Administration hat diesen Tausch beendet. Eure Sammlungen wurden nicht angepasst. Trage erhaltene und abgegebene Hefte bitte selbst ein.'
		);
	});

	it('reloads the trade when the partner confirmed first', async () => {
		const user = await open(acceptedTrade, 'cancel-trade-button');
		mocks.cancelTrade.mockRejectedValueOnce(failure('trade_receipt_confirmed'));
		mocks.fetchTrade.mockResolvedValueOnce(confirmedByMira);
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Mira hat den Erhalt gerade bestätigt. Der Tausch lässt sich nicht mehr abbrechen.'
			)
		);
		expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
		expect(screen.getByTestId('trade-locked-hint')).toBeInTheDocument();
		expect(screen.queryByTestId('cancel-trade-button')).not.toBeInTheDocument();
	});

	it.each([
		['confirming', acceptedTrade, 'complete-trade-button', mocks.completeTrade],
		['cancelling', acceptedTrade, 'cancel-trade-button', mocks.cancelTrade]
	])('reloads a trade that changed before %s', async (_, trade, testid, action) => {
		const user = await open(trade, testid);
		action.mockRejectedValueOnce(failure('invalid_trade_transition'));
		mocks.fetchTrade.mockResolvedValueOnce({ ...trade, status: 'cancelled' });
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tausch hat sich inzwischen geändert.'
			)
		);
		expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
		expect(screen.getByText('Abgebrochen')).toBeInTheDocument();
	});

	it('reloads a proposal that was withdrawn before it was accepted', async () => {
		mocks.fetchTrade.mockReset();
		mocks.fetchTrade
			.mockResolvedValueOnce(proposedTrade)
			.mockResolvedValueOnce({ ...proposedTrade, status: 'cancelled' });
		mocks.acceptTrade.mockRejectedValueOnce(failure('invalid_trade_transition'));
		render(TradeDetailPage);
		await userEvent.click(await screen.findByRole('button', { name: 'Tausch annehmen' }));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tausch hat sich inzwischen geändert.'
			)
		);
		expect(screen.getByText('Abgebrochen')).toBeInTheDocument();
	});

	it('names the change even if the trade cannot be reloaded', async () => {
		const user = await open(acceptedTrade, 'cancel-trade-button');
		mocks.cancelTrade.mockRejectedValueOnce(failure('invalid_trade_transition'));
		mocks.fetchTrade.mockRejectedValueOnce(new Error('offline'));
		await user.click(screen.getByTestId('confirm-button'));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tausch hat sich inzwischen geändert.'
			)
		);
		expect(screen.getByText('Tausch mit Mira')).toBeInTheDocument();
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
		[new ApiError(409, { code: 'conflict' }), 'Bitte lade die Seite neu.'],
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
