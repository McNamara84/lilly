import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import TradesPage from '../src/routes/admin/trades/+page.svelte';
import type { OneSidedTrade } from '#lib/api/admin.js';

const trade = (overrides: Partial<OneSidedTrade> = {}): OneSidedTrade => ({
	id: 17,
	confirmed_by: 'Anna',
	waiting_for: 'Ben',
	issue_count: 6,
	accepted_at: '2026-11-20T10:00:00',
	// Already the next day in Germany.
	confirmed_at: '2026-12-02T23:30:00',
	...overrides
});
const fetchMock = vi.fn();
const answer = (status: number, body: unknown = null) =>
	new Response(body === null ? null : JSON.stringify(body), { status });
const list = (trades: OneSidedTrade[], total = trades.length) => answer(200, { total, trades });

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('admin trades page', () => {
	it('shows who confirmed and who is still missing', async () => {
		fetchMock.mockResolvedValueOnce(list([trade()]));
		render(TradesPage);
		expect(screen.getByTestId('loading-indicator')).toBeInTheDocument();

		const entry = await screen.findByRole('article', { name: 'Tausch Nr. 17' });
		expect(entry).toHaveTextContent('Anna hat den Erhalt am 03.12.2026 bestätigt.');
		expect(entry).toHaveTextContent('Es fehlt die Bestätigung von Ben.');
		expect(entry).toHaveTextContent('6 Hefte, angenommen am 20.11.2026');
		expect(screen.queryByTestId('more-trades')).not.toBeInTheDocument();
		expect(screen.queryByTestId('loading-indicator')).not.toBeInTheDocument();
	});

	it('says when nothing waits', async () => {
		fetchMock.mockResolvedValueOnce(list([]));
		render(TradesPage);

		expect(await screen.findByTestId('empty-state')).toHaveTextContent(
			'Zurzeit wartet kein Tausch auf eine zweite Bestätigung.'
		);
	});

	it('says how many trades are not shown', async () => {
		const trades = Array.from({ length: 100 }, (_, index) => trade({ id: index + 1 }));
		fetchMock.mockResolvedValueOnce(list(trades, 130));
		render(TradesPage);

		expect(await screen.findByTestId('more-trades')).toHaveTextContent('100 von 130 Tauschen');
		expect(screen.getAllByTestId('one-sided-trade')).toHaveLength(100);
	});

	it('loads the list again after a failure', async () => {
		fetchMock.mockResolvedValueOnce(answer(500)).mockResolvedValueOnce(list([trade()]));
		render(TradesPage);

		const alert = await screen.findByTestId('error-message');
		expect(alert).toHaveTextContent('Die Tausche konnten nicht geladen werden.');
		await userEvent.click(within(alert).getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('one-sided-trade')).toBeInTheDocument();
		expect(screen.queryByTestId('error-message')).not.toBeInTheDocument();
	});

	it('ends a trade after a confirmation', async () => {
		fetchMock.mockResolvedValueOnce(list([trade(), trade({ id: 18 })]));
		render(TradesPage);
		const [button] = await screen.findAllByRole('button', { name: 'Tausch beenden' });
		expect(button).toHaveAccessibleDescription('Tausch Nr. 17');

		await userEvent.click(button);
		const dialog = screen.getByRole('alertdialog', { name: 'Tausch Nr. 17 beenden?' });
		expect(dialog).toHaveAccessibleDescription(
			'Der Tausch wird für beide abgebrochen. Ihre Hefte sind wieder frei, und beide erhalten eine Benachrichtigung. Die Sammlungen ändern sich nicht. Danach können sich beide dort nicht mehr schreiben.'
		);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
		expect(fetchMock).toHaveBeenCalledOnce();

		await userEvent.click(button);
		fetchMock.mockResolvedValueOnce(answer(204)).mockResolvedValueOnce(list([trade({ id: 18 })]));
		await userEvent.click(
			within(screen.getByTestId('confirm-dialog')).getByRole('button', { name: 'Tausch beenden' })
		);

		await waitFor(() => expect(screen.getAllByTestId('one-sided-trade')).toHaveLength(1));
		expect(fetchMock.mock.calls[1]).toEqual([
			'/api/v1/admin/trades/17/cancel',
			expect.objectContaining({ method: 'POST' })
		]);
		expect(screen.queryByRole('article', { name: 'Tausch Nr. 17' })).not.toBeInTheDocument();
		expect(screen.getByRole('status')).toHaveTextContent('Tausch Nr. 17 wurde beendet.');
		await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
	});

	it('reloads the list when the trade changed in the meantime', async () => {
		fetchMock
			.mockResolvedValueOnce(list([trade()]))
			.mockResolvedValueOnce(answer(409, { error: 'English', code: 'trade_not_one_sided' }))
			.mockResolvedValueOnce(list([]));
		render(TradesPage);
		await userEvent.click(await screen.findByTestId('end-trade-button'));
		await userEvent.click(screen.getByTestId('confirm-button'));

		expect(await screen.findByTestId('empty-state')).toBeInTheDocument();
		expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
		expect(screen.getByRole('status')).toHaveTextContent(
			'Dieser Tausch wartet nicht mehr auf eine Bestätigung.'
		);
	});

	it('keeps the question open after another failure', async () => {
		fetchMock
			.mockResolvedValueOnce(list([trade()]))
			.mockResolvedValueOnce(answer(500, { error: 'Interner Fehler' }));
		render(TradesPage);
		await userEvent.click(await screen.findByTestId('end-trade-button'));
		await userEvent.click(screen.getByTestId('confirm-button'));

		expect(await screen.findByTestId('confirm-error')).not.toHaveTextContent('Interner Fehler');
		expect(screen.getByTestId('one-sided-trade')).toBeInTheDocument();
	});
});
