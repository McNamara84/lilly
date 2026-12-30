import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { act, render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import TradesPage from '../src/routes/trades/+page.svelte';
import OffersPage from '../src/routes/trades/offers/+page.svelte';
import WantedPage from '../src/routes/trades/wanted/+page.svelte';
import TradeMatchCard from '../src/lib/components/trade/TradeMatchCard.svelte';
import TradeSummaryCard from '../src/lib/components/trade/TradeSummaryCard.svelte';
import { noRatings } from './fixtures/ratings';
import { secondSkulls } from './fixtures/editions';
import { entry as onlyEditionEntry } from './fixtures/offline';

const mocks = vi.hoisted(() => ({
	getAuthState: vi.fn(),
	fetchMatches: vi.fn(),
	fetchOpenTrades: vi.fn(),
	fetchClosedTrades: vi.fn(),
	createTradeProposal: vi.fn(),
	fetchTradeOffers: vi.fn(),
	fetchWantedEntries: vi.fn(),
	deleteWantedEntry: vi.fn(),
	updateCollectionEntry: vi.fn(),
	fetchListShares: vi.fn(),
	goto: vi.fn()
}));

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mocks.getAuthState()
}));

vi.mock('#lib/api/trades.js', () => ({
	fetchMatches: (...args: unknown[]) => mocks.fetchMatches(...args),
	fetchOpenTrades: (...args: unknown[]) => mocks.fetchOpenTrades(...args),
	fetchClosedTrades: (...args: unknown[]) => mocks.fetchClosedTrades(...args),
	createTradeProposal: (...args: unknown[]) => mocks.createTradeProposal(...args),
	fetchTradeOffers: (...args: unknown[]) => mocks.fetchTradeOffers(...args),
	fetchWantedEntries: (...args: unknown[]) => mocks.fetchWantedEntries(...args),
	deleteWantedEntry: (...args: unknown[]) => mocks.deleteWantedEntry(...args)
}));

vi.mock('#lib/api/collection.js', () => ({
	updateCollectionEntry: (...args: unknown[]) => mocks.updateCollectionEntry(...args)
}));

vi.mock('#lib/api/list-shares.js', () => ({
	fetchListShares: () => mocks.fetchListShares(),
	updateListShare: vi.fn()
}));

vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => mocks.goto(...args) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const partner = {
	id: 2,
	display_name: 'Tauschpartnerin',
	avatar_path: null,
	location: 'Berlin'
};

const myOffer = {
	entry_id: 10,
	wanted_entry_id: 90,
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 2,
	edition: secondSkulls.edition!,
	edition_specified: true,
	wanted_edition_specified: false,
	condition_grade: 'Z2' as const
};

const partnerOffer = {
	...myOffer,
	entry_id: 20,
	wanted_entry_id: 91,
	issue_id: 7,
	issue_number: 7,
	title: 'Gesuchtes Heft',
	series_id: 2,
	series_name: 'John Sinclair',
	series_slug: 'john-sinclair',
	copy_number: 1,
	condition_grade: 'Z1' as const
};

const match = {
	id: 5,
	status: 'active' as const,
	revision: 1,
	changed_at: '2026-08-10T08:00:00Z',
	partner,
	partner_rating_summary: noRatings,
	my_offers: [myOffer],
	partner_offers: [partnerOffer],
	match_score: 88,
	open_trade_id: null,
	open_trade_status: null
};

const trade = {
	id: 8,
	match_id: 5,
	status: 'proposed' as const,
	role: 'initiator' as const,
	partner,
	partner_rating_summary: noRatings,
	my_rating: null,
	received_rating: null,
	my_rating_removed: false,
	received_rating_report: null,
	my_offers: [myOffer],
	partner_offers: [partnerOffer],
	thread_id: 12,
	cancellation_reason: null,
	proposed_at: '2026-08-10T08:00:00Z',
	accepted_at: null,
	cancelled_at: null,
	completed_at: null,
	my_completion_confirmed_at: null,
	partner_completion_confirmed_at: null,
	updated_at: '2026-08-10T08:00:00Z'
};

const offer = {
	...myOffer,
	offering_user_id: 1,
	offering_user_display_name: 'Sammler'
};

const wanted = {
	...partnerOffer,
	condition_grade: null
};

function authenticatedState() {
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

function page<T>(data: T[]) {
	return { data, page: 1, per_page: 50, total: data.length };
}

describe('Trades hub', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAuthState.mockReturnValue(authenticatedState());
		mocks.fetchMatches.mockResolvedValue(page([match]));
		mocks.fetchOpenTrades.mockResolvedValue(page([trade]));
		mocks.fetchClosedTrades.mockResolvedValue(page([]));
		mocks.createTradeProposal.mockResolvedValue(trade);
	});

	it('keeps tabs disabled until initial data is ready and then opens the history', async () => {
		const result = page([match]);
		const pendingMatches = Promise.withResolvers<typeof result>();
		mocks.fetchMatches.mockReturnValueOnce(pendingMatches.promise);
		render(TradesPage);

		expect(screen.getByTestId('matches-tab')).toBeDisabled();
		expect(screen.getByTestId('active-trades-tab')).toBeDisabled();
		const historyTab = screen.getByTestId('trade-history-tab');
		expect(historyTab).toBeDisabled();

		await act(() => pendingMatches.resolve(result));
		await waitFor(() => expect(historyTab).toBeEnabled());
		await userEvent.click(historyTab);
		expect(historyTab).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByTestId('trade-history-panel')).toBeInTheDocument();
	});

	it('loads matches and active trades and links to list management', async () => {
		render(TradesPage);

		await waitFor(() => expect(screen.getByTestId('trade-match-card')).toBeInTheDocument());
		expect(mocks.fetchMatches).toHaveBeenCalledWith({ per_page: 50 });
		expect(mocks.fetchOpenTrades).toHaveBeenCalledWith({ per_page: 50 });
		expect(mocks.fetchClosedTrades).toHaveBeenCalledWith({ per_page: 50 });
		expect(screen.getByText('Tauschpartnerin')).toBeInTheDocument();
		expect(screen.getByLabelText('Match-Score 88 Prozent')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Tauschbare Hefte' })).toHaveAttribute(
			'href',
			'/trades/offers'
		);
		expect(screen.getByRole('link', { name: 'Wunschliste' })).toHaveAttribute(
			'href',
			'/trades/wanted'
		);
	});

	it('switches to active trades', async () => {
		render(TradesPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('matches-panel')).toBeInTheDocument());
		expect(screen.queryByRole('tab')).not.toBeInTheDocument();
		await user.click(screen.getByTestId('active-trades-tab'));

		expect(screen.getByTestId('active-trades-tab')).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByTestId('matches-tab')).toHaveAttribute('aria-pressed', 'false');
		expect(screen.getByTestId('trade-summary-card')).toHaveTextContent(
			'Tausch mit Tauschpartnerin'
		);
		expect(screen.getByRole('link', { name: 'Details und Nachrichten' })).toHaveAttribute(
			'href',
			'/trades/8'
		);
	});

	it('moves a newly created proposal into the active-trades tab', async () => {
		mocks.fetchOpenTrades.mockResolvedValue(
			page([
				{ ...trade, id: 99, match_id: 99, partner: { ...partner, display_name: 'Andere Person' } }
			])
		);
		render(TradesPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Tausch vorschlagen' })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('button', { name: 'Tausch vorschlagen' }));

		await waitFor(() => expect(mocks.createTradeProposal).toHaveBeenCalledWith(5, [10], [20]));
		expect(screen.getByTestId('active-trades-panel')).toBeInTheDocument();
		expect(screen.getAllByTestId('trade-summary-card')).toHaveLength(2);
	});

	it('validates item selection and reports proposal failures', async () => {
		mocks.createTradeProposal.mockRejectedValueOnce(new UserError('Vorschlag kollidiert'));
		render(TradesPage);
		const user = userEvent.setup();

		await screen.findByRole('button', { name: 'Tausch vorschlagen' });
		const [offeredCheckbox, requestedCheckbox] = screen.getAllByRole('checkbox');
		await user.click(offeredCheckbox);
		expect(screen.getByRole('button', { name: 'Tausch vorschlagen' })).toBeDisabled();
		await user.click(offeredCheckbox);
		await user.click(requestedCheckbox);
		expect(screen.getByRole('button', { name: 'Tausch vorschlagen' })).toBeDisabled();
		await user.click(requestedCheckbox);
		await user.click(screen.getByRole('button', { name: 'Tausch vorschlagen' }));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Vorschlag kollidiert')
		);
	});

	it('links an existing open match to its trade instead of proposing again', async () => {
		mocks.fetchMatches.mockResolvedValue(
			page([{ ...match, open_trade_id: 8, open_trade_status: 'proposed' as const }])
		);
		render(TradesPage);

		const link = await screen.findByRole('link', { name: 'Offenen Tausch ansehen' });
		expect(link).toHaveAttribute('href', '/trades/8');
		expect(screen.queryByRole('button', { name: 'Tausch vorschlagen' })).not.toBeInTheDocument();
	});

	it('renders empty states and API errors', async () => {
		mocks.fetchMatches.mockResolvedValue(page([]));
		mocks.fetchOpenTrades.mockResolvedValue(page([]));
		const empty = render(TradesPage);
		const user = userEvent.setup();
		await waitFor(() =>
			expect(screen.getByText('Noch keine Tauschvorschläge')).toBeInTheDocument()
		);
		await user.click(screen.getByTestId('trade-history-tab'));
		expect(screen.getByText('Noch keine abgeschlossenen Tausche')).toBeInTheDocument();
		empty.unmount();

		mocks.fetchMatches.mockRejectedValueOnce(new UserError('Matching nicht erreichbar'));
		render(TradesPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Matching nicht erreichbar')
		);
	});

	it('uses a fallback error and redirects anonymous users', async () => {
		mocks.fetchMatches.mockRejectedValueOnce('offline');
		const failed = render(TradesPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Tauschdaten konnten nicht geladen werden.'
			)
		);
		failed.unmount();

		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		render(TradesPage);
		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
	});

	it('waits for authentication initialization before loading or redirecting', () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });
		const view = render(TradesPage);

		expect(screen.getByTestId('trades-loading')).toBeInTheDocument();
		expect(mocks.fetchMatches).not.toHaveBeenCalled();
		expect(mocks.fetchOpenTrades).not.toHaveBeenCalled();
		expect(mocks.fetchClosedTrades).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		view.unmount();
	});

	it('shows the loading state, an empty active-trades state and switches back to matches', async () => {
		let resolveMatches!: (value: {
			data: (typeof match)[];
			page: number;
			per_page: number;
			total: number;
		}) => void;
		let resolveTrades!: (value: {
			data: (typeof trade)[];
			page: number;
			per_page: number;
			total: number;
		}) => void;
		let resolveHistory!: (value: {
			data: (typeof trade)[];
			page: number;
			per_page: number;
			total: number;
		}) => void;
		mocks.fetchMatches.mockReturnValue(
			new Promise((resolve) => {
				resolveMatches = resolve;
			})
		);
		mocks.fetchOpenTrades.mockReturnValue(
			new Promise((resolve) => {
				resolveTrades = resolve;
			})
		);
		mocks.fetchClosedTrades.mockReturnValue(
			new Promise((resolve) => {
				resolveHistory = resolve;
			})
		);
		const view = render(TradesPage);
		const user = userEvent.setup();

		expect(screen.getByTestId('trades-loading')).toBeInTheDocument();
		resolveMatches(page([match]));
		resolveTrades(page([]));
		resolveHistory(page([]));
		await waitFor(() => expect(screen.getByTestId('matches-panel')).toBeInTheDocument());

		await user.click(screen.getByTestId('active-trades-tab'));
		expect(screen.getByText('Noch keine offenen Tausche')).toBeInTheDocument();
		await user.click(screen.getByTestId('matches-tab'));
		expect(screen.getByTestId('trade-match-card')).toBeInTheDocument();
		view.unmount();
	});

	it('shows completed and cancelled trades in the history tab', async () => {
		mocks.fetchClosedTrades.mockResolvedValue(
			page([
				{
					...trade,
					id: 18,
					status: 'completed' as const,
					completed_at: '2026-08-12T12:00:00Z'
				},
				{ ...trade, id: 19, status: 'cancelled' as const }
			])
		);
		render(TradesPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('matches-panel')).toBeInTheDocument());
		await user.click(screen.getByTestId('trade-history-tab'));

		expect(screen.getByTestId('trade-history-tab')).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getAllByTestId('trade-summary-card')).toHaveLength(2);
		expect(screen.getByText('Abgeschlossen')).toBeInTheDocument();
		expect(screen.getByText('Abgebrochen')).toBeInTheDocument();
	});

	it('loads every page of closed trades into the history', async () => {
		const firstPage = Array.from({ length: 50 }, (_, index) => ({
			...trade,
			id: index + 1,
			status: 'completed' as const
		}));
		const secondPage = [
			{ ...trade, id: 51, status: 'cancelled' as const },
			{ ...trade, id: 52, status: 'completed' as const }
		];
		mocks.fetchClosedTrades
			.mockResolvedValueOnce({ data: firstPage, page: 1, per_page: 50, total: 52 })
			.mockResolvedValueOnce({ data: secondPage, page: 2, per_page: 50, total: 52 });
		render(TradesPage);
		const user = userEvent.setup();

		await waitFor(() => expect(mocks.fetchClosedTrades).toHaveBeenCalledTimes(2));
		expect(mocks.fetchClosedTrades).toHaveBeenNthCalledWith(2, { page: 2, per_page: 50 });
		await user.click(screen.getByTestId('trade-history-tab'));

		expect(screen.getAllByTestId('trade-summary-card')).toHaveLength(52);
	});
});

describe('Trade cards', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.createTradeProposal.mockResolvedValue(trade);
	});

	it('renders avatar and local covers only and proposes without a callback', async () => {
		const richMatch = {
			...match,
			partner: { ...partner, avatar_path: '/avatars/partner.jpg', location: null },
			my_offers: [
				{ ...myOffer, cover_local_path: '/covers/local.jpg', cover_url: '/covers/ignored.jpg' }
			],
			partner_offers: [
				{ ...partnerOffer, cover_local_path: null, cover_url: 'https://img.example/remote.jpg' }
			]
		};
		const view = render(TradeMatchCard, { match: richMatch });
		const user = userEvent.setup();

		expect(document.querySelector('img[src="/avatars/partner.jpg"]')).toBeInTheDocument();
		expect(document.querySelector('img[src="/covers/local.jpg"]')).toBeInTheDocument();
		expect(document.querySelectorAll('img')).toHaveLength(2);
		expect(screen.queryByText('Berlin')).not.toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Tausch vorschlagen' }));
		await waitFor(() => expect(mocks.createTradeProposal).toHaveBeenCalledWith(5, [10], [20]));
		view.unmount();
	});

	it('links the details of an issue without changing the selection', async () => {
		render(TradeMatchCard, { match });
		const own = screen.getByRole('link', { name: 'Details zu Heft #42: Dunkle Zukunft' });
		expect(own).toHaveAttribute('href', '/issues/42');
		expect(own).toHaveTextContent('Details');
		const boxes = screen.getAllByRole('checkbox');
		expect(screen.getAllByRole('link', { name: /^Details zu Heft #/ })).toHaveLength(boxes.length);
		expect(own.closest('label')).toBeNull();

		// jsdom cannot open the page.
		window.addEventListener('click', (event) => event.preventDefault(), { once: true });
		const before = boxes.map((box) => (box as HTMLInputElement).checked);
		await userEvent.click(own);
		expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual(before);
	});

	it('shows local covers of the partner and never remote ones of the own offers', () => {
		render(TradeMatchCard, {
			match: {
				...match,
				my_offers: [
					{ ...myOffer, cover_local_path: null, cover_url: 'https://img.example/remote.jpg' }
				],
				partner_offers: [{ ...partnerOffer, cover_local_path: '/covers/partner.jpg' }]
			}
		});

		const sources = [...document.querySelectorAll('img')].map((image) => image.getAttribute('src'));
		expect(sources).toEqual(['/covers/partner.jpg']);
	});

	it('tells which edition a borrowed cover belongs to', () => {
		const borrowed = { cover_local_path: '/covers/first.jpg', cover_edition: '1. Auflage' };
		render(TradeMatchCard, {
			match: {
				...match,
				my_offers: [{ ...myOffer, ...borrowed }],
				partner_offers: [{ ...partnerOffer, ...borrowed, cover_local_path: null }]
			}
		});

		const notes = screen.getAllByText(/Cover: 1\. Auflage/);
		expect(notes).toHaveLength(1);
		expect(notes[0]).toHaveTextContent('Dunkle Zukunft · Z2 · 2. Auflage · Cover: 1. Auflage');
	});

	it('shows the fallback proposal error', async () => {
		mocks.createTradeProposal.mockRejectedValueOnce('offline');
		const view = render(TradeMatchCard, { match });
		const user = userEvent.setup();

		await user.click(screen.getByRole('button', { name: 'Tausch vorschlagen' }));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Tauschvorschlag konnte nicht erstellt werden.'
			)
		);
		view.unmount();
	});

	it('names the offered edition unless the series has only one', () => {
		const view = render(TradeMatchCard, {
			match: {
				...match,
				my_offers: [{ ...myOffer, edition: onlyEditionEntry.edition! }],
				partner_offers: [
					partnerOffer,
					{ ...partnerOffer, entry_id: 21, title: 'Fundstück', edition_specified: false }
				]
			}
		});

		expect(screen.getByText('Dunkle Zukunft · Z2')).toBeInTheDocument();
		expect(screen.getByText('Gesuchtes Heft · Z1 · 2. Auflage')).toBeInTheDocument();
		expect(
			screen.getByText('Fundstück · Z1 · Auflage unbekannt (Nr. der 2. Auflage)')
		).toBeInTheDocument();
		view.unmount();
	});

	it('guards invalid and duplicate proposal submissions', async () => {
		let resolveProposal!: (value: typeof trade) => void;
		mocks.createTradeProposal.mockReturnValue(
			new Promise((resolve) => {
				resolveProposal = resolve;
			})
		);
		const view = render(TradeMatchCard, { match });
		const user = userEvent.setup();
		const button = screen.getByRole('button', { name: 'Tausch vorschlagen' });
		const [offeredCheckbox, requestedCheckbox] = screen.getAllByRole('checkbox');
		const dispatchClick = () =>
			button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

		await user.click(offeredCheckbox);
		dispatchClick();
		expect(mocks.createTradeProposal).not.toHaveBeenCalled();

		await user.click(offeredCheckbox);
		await user.click(requestedCheckbox);
		dispatchClick();
		expect(mocks.createTradeProposal).not.toHaveBeenCalled();

		await user.click(requestedCheckbox);
		dispatchClick();
		expect(mocks.createTradeProposal).toHaveBeenCalledTimes(1);
		dispatchClick();
		expect(mocks.createTradeProposal).toHaveBeenCalledTimes(1);

		await act(async () => resolveProposal(trade));
		view.unmount();
	});

	it('renders accepted and received proposal labels', () => {
		const accepted = render(TradeSummaryCard, {
			trade: { ...trade, status: 'accepted' as const }
		});
		expect(screen.getByText('Aktiv')).toBeInTheDocument();
		accepted.unmount();

		const received = render(TradeSummaryCard, {
			trade: { ...trade, role: 'responder' as const }
		});
		expect(screen.getByText('Vorschlag erhalten')).toBeInTheDocument();
		received.unmount();
	});
});

describe('Trade list management pages', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getAuthState.mockReturnValue(authenticatedState());
		mocks.fetchTradeOffers.mockResolvedValue(page([offer]));
		mocks.fetchWantedEntries.mockResolvedValue(page([wanted]));
		mocks.updateCollectionEntry.mockResolvedValue({});
		mocks.deleteWantedEntry.mockResolvedValue(undefined);
		const share = { enabled: false, show_edition: false, show_condition: false, token: null };
		mocks.fetchListShares.mockResolvedValue({
			wanted: share,
			trade: { ...share, enabled: true, token: 'secret' }
		});
	});

	it('offers the share settings of the matching list', async () => {
		const offersView = render(OffersPage);
		await waitFor(() =>
			expect(screen.getByTestId('list-share-summary')).toHaveTextContent(
				'Tauschliste per Link teilen – aktiv'
			)
		);
		offersView.unmount();

		render(WantedPage);
		await waitFor(() =>
			expect(screen.getByTestId('list-share-summary')).toHaveTextContent(
				'Wunschliste per Link teilen – aus'
			)
		);
	});

	it('lists and deactivates an offered duplicate', async () => {
		render(OffersPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByTestId('offer-card')).toHaveTextContent('Dunkle Zukunft')
		);
		expect(screen.getByRole('link', { name: 'Dunkle Zukunft' })).toHaveAttribute(
			'href',
			'/issues/42'
		);
		expect(mocks.fetchTradeOffers).toHaveBeenCalledWith({ per_page: 100 });
		await user.click(screen.getByRole('button', { name: 'Nicht mehr tauschbar' }));

		await waitFor(() =>
			expect(mocks.updateCollectionEntry).toHaveBeenCalledWith(10, { status: 'owned' })
		);
		expect(screen.getByText('Noch keine Tauschangebote.')).toBeInTheDocument();
	});

	it('lists and removes a wanted entry', async () => {
		render(WantedPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByTestId('wanted-card')).toHaveTextContent('Gesuchtes Heft')
		);
		expect(screen.getByRole('link', { name: 'Gesuchtes Heft' })).toHaveAttribute(
			'href',
			`/issues/${wanted.issue_id}`
		);
		expect(mocks.fetchWantedEntries).toHaveBeenCalledWith({ per_page: 100 });
		await user.click(screen.getByRole('button', { name: 'Entfernen' }));

		await waitFor(() => expect(mocks.deleteWantedEntry).toHaveBeenCalledWith(20));
		expect(screen.getByText('Deine Wunschliste ist leer.')).toBeInTheDocument();
	});

	it('names editions on offer and wanted cards unless the series has only one', async () => {
		const edition = onlyEditionEntry.edition!;
		mocks.fetchTradeOffers.mockResolvedValue(
			page([
				{ ...offer, edition },
				{ ...offer, entry_id: 11 },
				{ ...offer, entry_id: 12, edition_specified: false }
			])
		);
		const offersView = render(OffersPage);
		expect(await screen.findByText('Exemplar 2')).toBeInTheDocument();
		expect(screen.getByText('2. Auflage · Exemplar 2')).toBeInTheDocument();
		expect(
			screen.getByText('Auflage unbekannt (Nr. der 2. Auflage) · Exemplar 2')
		).toBeInTheDocument();
		offersView.unmount();

		mocks.fetchWantedEntries.mockResolvedValue(
			page([
				{ ...wanted, edition },
				{ ...wanted, entry_id: 21 },
				{ ...wanted, entry_id: 22, edition_specified: false }
			])
		);
		const wantedView = render(WantedPage);
		const cards = await screen.findAllByTestId('wanted-card');
		expect(cards[0]).not.toHaveTextContent('Auflage');
		expect(cards[1]).toHaveTextContent('2. Auflage');
		expect(cards[2]).toHaveTextContent('Jede Auflage (Nr. der 2. Auflage)');
		wantedView.unmount();
	});

	it('keeps entries visible and reports mutation failures', async () => {
		mocks.updateCollectionEntry.mockRejectedValueOnce(new UserError('Reserviert'));
		render(OffersPage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('offer-card')).toBeInTheDocument());
		await user.click(screen.getByRole('button', { name: 'Nicht mehr tauschbar' }));
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Reserviert'));
		expect(screen.getByTestId('offer-card')).toBeInTheDocument();
	});

	it('shows list and fallback mutation errors', async () => {
		mocks.fetchWantedEntries.mockRejectedValueOnce(new UserError('Listenfehler'));
		const failedList = render(WantedPage);
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Listenfehler'));
		failedList.unmount();

		mocks.fetchWantedEntries.mockResolvedValue(page([wanted]));
		mocks.deleteWantedEntry.mockRejectedValueOnce('untyped');
		render(WantedPage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('wanted-card')).toBeInTheDocument());
		await user.click(screen.getByRole('button', { name: 'Entfernen' }));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Der Wunsch konnte nicht entfernt werden.'
			)
		);
	});

	it('shows the loading states while both lists are pending', () => {
		mocks.fetchTradeOffers.mockReturnValue(new Promise(() => {}));
		const offersView = render(OffersPage);
		expect(screen.getByText('Wird geladen …')).toBeInTheDocument();
		offersView.unmount();

		mocks.fetchWantedEntries.mockReturnValue(new Promise(() => {}));
		const wantedView = render(WantedPage);
		expect(screen.getByText('Wird geladen …')).toBeInTheDocument();
		wantedView.unmount();
	});

	it('redirects anonymous list visitors without loading data', async () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		const offersView = render(OffersPage);
		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mocks.fetchTradeOffers).not.toHaveBeenCalled();
		offersView.unmount();

		vi.clearAllMocks();
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		const wantedView = render(WantedPage);
		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mocks.fetchWantedEntries).not.toHaveBeenCalled();
		wantedView.unmount();
	});

	it('waits for authentication initialization on both list pages', () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });
		const offersView = render(OffersPage);
		expect(screen.getByText('Wird geladen …')).toBeInTheDocument();
		expect(mocks.fetchTradeOffers).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		offersView.unmount();

		const wantedView = render(WantedPage);
		expect(screen.getByText('Wird geladen …')).toBeInTheDocument();
		expect(mocks.fetchWantedEntries).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		wantedView.unmount();
	});

	it('covers the complementary list and mutation error variants', async () => {
		mocks.fetchTradeOffers.mockRejectedValueOnce('offline');
		const failedOffers = render(OffersPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Tauschangebote konnten nicht geladen werden.'
			)
		);
		failedOffers.unmount();

		mocks.fetchTradeOffers.mockResolvedValue(page([offer]));
		mocks.updateCollectionEntry.mockRejectedValueOnce('offline');
		const offerMutation = render(OffersPage);
		const offerUser = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('offer-card')).toBeInTheDocument());
		await offerUser.click(screen.getByRole('button', { name: 'Nicht mehr tauschbar' }));
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Das Angebot konnte nicht entfernt werden.'
			)
		);
		offerMutation.unmount();

		mocks.fetchWantedEntries.mockRejectedValueOnce('offline');
		const failedWanted = render(WantedPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Wunschliste konnte nicht geladen werden.'
			)
		);
		failedWanted.unmount();

		mocks.fetchWantedEntries.mockResolvedValue(page([wanted]));
		mocks.deleteWantedEntry.mockRejectedValueOnce(new UserError('Noch reserviert'));
		const wantedMutation = render(WantedPage);
		const wantedUser = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('wanted-card')).toBeInTheDocument());
		await wantedUser.click(screen.getByRole('button', { name: 'Entfernen' }));
		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Noch reserviert'));
		wantedMutation.unmount();
	});

	it('shows a typed offer-list error', async () => {
		mocks.fetchTradeOffers.mockRejectedValueOnce(new UserError('Angebotsliste gesperrt'));
		const view = render(OffersPage);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Angebotsliste gesperrt')
		);
		view.unmount();
	});
});
