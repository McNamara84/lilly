import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ReportsPage from '../src/routes/admin/reports/+page.svelte';
import type { OpenReport, OpenReports, ReportedEntry } from '#lib/api/reports.js';
import { getAdminReports, loadAdminReports } from '#lib/stores/admin-reports.svelte.js';

vi.mock('$app/paths', () => ({
	resolve: (path: string, parameters?: Record<string, string>) =>
		path.replace('[id]', parameters?.id ?? '')
}));

const EMPTY: OpenReports = { total: 0, entries: [] };
const report = (overrides: Partial<OpenReport> = {}): OpenReport => ({
	id: 3,
	reason: 'insult',
	note: null,
	created_at: '2026-12-26T10:00:00',
	content_changed: false,
	...overrides
});
const comment = {
	kind: 'novel_comment' as const,
	comment_id: 5,
	novel_id: 4201,
	novel_title: 'Dunkle Zukunft',
	issue_id: 42,
	issue_number: 7,
	series_name: 'Maddrax',
	text: '<b>Gemeldeter Text</b>',
	hidden: false
};
const rating = {
	kind: 'trade_rating' as const,
	trade_id: 8,
	trade_status: 'completed' as const,
	trade_completed_at: '2026-12-20T10:00:00',
	rated_name: 'Mira',
	rater_name: 'Jo',
	scores: { reliability: 1, condition_accuracy: 2 }
};

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = null) =>
	new Response(body === null ? null : JSON.stringify(body), { status });
const list = (...entries: ReportedEntry[]): OpenReports => ({
	total: entries.reduce((sum, entry) => sum + entry.reports.length, 0),
	entries
});

async function show(reports: OpenReports) {
	fetchMock.mockResolvedValueOnce(answer(200, reports));
	await loadAdminReports();
	render(ReportsPage);
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => vi.unstubAllGlobals());

describe('admin reports page', () => {
	// Runs first, while the shared store is still empty.
	it('waits for the reports', async () => {
		render(ReportsPage);
		expect(screen.getByTestId('loading-indicator')).toBeInTheDocument();
		expect(getAdminReports().count).toBe(0);
		fetchMock.mockResolvedValueOnce(answer(500));
		await loadAdminReports();
		expect(await screen.findByRole('alert')).toHaveTextContent('konnten nicht geladen werden');
		expect(screen.queryByTestId('loading-indicator')).not.toBeInTheDocument();
		fetchMock.mockResolvedValueOnce(answer(200, EMPTY));
		await loadAdminReports();
		expect(await screen.findByTestId('empty-state')).toHaveTextContent('keine offenen Meldungen');
	});

	it('shows a reported comment as text with all its reports', async () => {
		await show(
			list({
				content: comment,
				reports: [
					report({ note: '<i>Bitte prüfen</i>' }),
					report({ id: 4, reason: 'spam', content_changed: true })
				]
			})
		);
		const entry = screen.getByRole('article', { name: /Kommentar zu Maddrax 7: Dunkle Zukunft/ });
		expect(within(entry).getByRole('link')).toHaveAttribute('href', '/issues/42');
		expect(screen.getByTestId('reported-text')).toHaveTextContent('<b>Gemeldeter Text</b>');
		expect(screen.getByTestId('report-note-text')).toHaveTextContent('<i>Bitte prüfen</i>');
		expect(within(entry).getByText('2 Meldungen')).toBeInTheDocument();
		const [first, second] = screen.getAllByTestId('open-report');
		expect(first).toHaveTextContent('Beleidigung, Hass oder Drohung');
		expect(within(first).queryByTestId('content-changed')).not.toBeInTheDocument();
		expect(within(second).getByTestId('content-changed')).toBeInTheDocument();
		expect(screen.queryByTestId('content-hidden')).not.toBeInTheDocument();
		expect(getAdminReports().count).toBe(2);
	});

	it('removes a comment only after a confirmation and moves the focus', async () => {
		await show(list({ content: comment, reports: [report()] }));
		vi.mocked(window.confirm).mockReturnValueOnce(false);
		await userEvent.click(screen.getByTestId('remove-content'));
		expect(fetchMock).toHaveBeenCalledOnce();

		const decision = Promise.withResolvers<Response>();
		fetchMock.mockReturnValueOnce(decision.promise).mockResolvedValueOnce(answer(200, EMPTY));
		await userEvent.click(screen.getByRole('button', { name: 'Kommentar entfernen' }));
		expect(screen.getByTestId('remove-content')).toBeDisabled();
		expect(screen.getByTestId('dismiss-report')).toBeDisabled();
		decision.resolve(answer(204));
		expect(await screen.findByTestId('empty-state')).toBeInTheDocument();
		expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/admin/reports/3/remove-content');
		expect(screen.getByRole('status')).toHaveTextContent('Der Inhalt wurde entfernt');
		expect(screen.getByTestId('admin-reports-title')).toHaveFocus();
	});

	it('shows a rating with its trade and can keep it', async () => {
		await show(list({ content: rating, reports: [report({ reason: 'retaliation' })] }));
		const entry = screen.getByRole('article', { name: 'Tauschbewertung für Mira von Jo' });
		expect(entry).toHaveTextContent(/Tausch 8, abgeschlossen am 20\.12\.2026/);
		expect(screen.getByTestId('reported-scores')).toHaveTextContent(
			'Zuverlässigkeit 1 von 5, Zustandsangaben 2 von 5'
		);
		expect(entry).toHaveTextContent('schlechte, aber ehrliche Bewertung');
		expect(screen.getByTestId('remove-content')).toHaveTextContent('Bewertung entfernen');

		fetchMock.mockResolvedValueOnce(answer(204)).mockResolvedValueOnce(answer(200, EMPTY));
		await userEvent.click(screen.getByRole('button', { name: 'Inhalt behalten' }));
		await waitFor(() =>
			expect(screen.getByRole('status')).toHaveTextContent('Die Meldung wurde abgeschlossen.')
		);
		expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/admin/reports/3/dismiss');
		expect(window.confirm).not.toHaveBeenCalled();
	});

	it('only closes reports about content that is gone and marks hidden comments', async () => {
		await show(
			list(
				{ content: { ...comment, text: null }, reports: [report()] },
				{
					content: { ...rating, scores: null, trade_completed_at: null },
					reports: [report({ id: 4, reason: 'mistake' })]
				},
				{ content: { ...comment, hidden: true }, reports: [report({ id: 6 })] }
			)
		);
		expect(screen.getAllByTestId('content-gone').map((note) => note.textContent.trim())).toEqual([
			'Das Mitglied hat den Kommentar inzwischen gelöscht.',
			'Die Bewertung wurde inzwischen zurückgezogen.'
		]);
		expect(screen.getAllByRole('button', { name: 'Meldung abschließen' })).toHaveLength(2);
		expect(screen.getAllByTestId('remove-content')).toHaveLength(1);
		expect(screen.getByTestId('content-hidden')).toBeInTheDocument();
	});

	it('says when more reports wait than the page shows', async () => {
		await show({ ...list({ content: comment, reports: [report()] }), total: 120 });
		expect(screen.getByTestId('more-reports')).toHaveTextContent(
			'Du siehst die 1 ältesten von 120 Meldungen.'
		);
	});

	it.each([
		[() => Promise.resolve(answer(409, { code: 'report_closed' })), 'schon abgeschlossen'],
		[() => Promise.reject(new TypeError('Failed to fetch')), 'nicht erreichbar']
	])('explains a failed decision and loads the list again', async (respond, text) => {
		const reports = list({ content: comment, reports: [report()] });
		await show(reports);
		fetchMock.mockImplementationOnce(respond).mockResolvedValueOnce(answer(200, reports));
		await userEvent.click(screen.getByTestId('dismiss-report'));
		await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(text));
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(screen.getByTestId('dismiss-report')).toBeEnabled();
	});

	it('offers another attempt when the reports cannot be loaded', async () => {
		fetchMock.mockResolvedValueOnce(answer(500, { error: 'internal' }));
		await loadAdminReports();
		render(ReportsPage);
		expect(screen.getByRole('alert')).toHaveTextContent('konnten nicht geladen werden');
		fetchMock.mockResolvedValueOnce(answer(200, EMPTY));
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
	});
});
