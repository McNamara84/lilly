import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	dismissReport,
	fetchOpenReports,
	removeReportedContent,
	reportComment,
	ReportError,
	reportReceivedRating
} from '../src/lib/api/reports';
import { COMMENT_REASONS, RATING_REASONS, reasonLabel } from '../src/lib/reports/reasons';

const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

const answer = (status: number, body: unknown = null) =>
	new Response(body === null ? null : JSON.stringify(body), { status });

describe('reports API', () => {
	beforeEach(() => mockFetch.mockReset());

	it('sends reports about comments and received ratings', async () => {
		mockFetch.mockResolvedValueOnce(answer(204));
		await reportComment(5, 'spam', null);
		expect(mockFetch).toHaveBeenLastCalledWith('/api/v1/novel-comments/5/reports', {
			method: 'POST',
			credentials: 'same-origin',
			headers: { 'Content-Type': 'application/json' },
			body: '{"reason":"spam","note":null}'
		});

		mockFetch.mockResolvedValueOnce(answer(200, { id: 8, received_rating_report: 'open' }));
		await expect(reportReceivedRating(8, 'pressure', 'Text')).resolves.toMatchObject({
			received_rating_report: 'open'
		});
		expect(mockFetch).toHaveBeenLastCalledWith(
			'/api/v1/me/trades/8/rating/reports',
			expect.objectContaining({ body: '{"reason":"pressure","note":"Text"}' })
		);
	});

	it('reads and decides reports', async () => {
		mockFetch.mockResolvedValueOnce(answer(200, { total: 0, entries: [] }));
		await expect(fetchOpenReports()).resolves.toEqual({ total: 0, entries: [] });
		mockFetch.mockImplementation(() => Promise.resolve(answer(204)));
		await removeReportedContent(3);
		await dismissReport(4);
		expect(mockFetch.mock.calls).toEqual([
			['/api/v1/admin/reports', { method: 'GET', credentials: 'same-origin' }],
			['/api/v1/admin/reports/3/remove-content', { method: 'POST', credentials: 'same-origin' }],
			['/api/v1/admin/reports/4/dismiss', { method: 'POST', credentials: 'same-origin' }]
		]);
	});

	it.each([
		[409, { code: 'already_reported' }, 'schon gemeldet'],
		[409, { code: 'report_closed' }, 'schon abgeschlossen'],
		[409, { code: 'reported_content_gone' }, 'inzwischen gelöscht'],
		[401, { code: 'unauthorized' }, 'melde dich erneut an'],
		[404, null, 'gibt es nicht mehr'],
		[429, { retry_after_seconds: 60 }, 'Bitte warte eine Minute.'],
		[429, { retry_after_seconds: 1800 }, 'Bitte warte 30 Minuten.'],
		[429, null, 'Bitte warte einen Moment.'],
		[500, { error: 'internal' }, 'versuche es später erneut']
	])('explains the status %i with %j', async (status, body, message) => {
		mockFetch.mockResolvedValueOnce(answer(status, body));
		const error = await reportComment(5, 'spam', null).catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(ReportError);
		expect((error as ReportError).message).toContain(message);
		expect((error as ReportError).code).toBe((body as { code?: string } | null)?.code ?? null);
	});

	it('explains a lost connection', async () => {
		mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(fetchOpenReports()).rejects.toThrow('gerade nicht erreichbar');
	});

	it('names every reason in German', () => {
		for (const { value, label } of [...COMMENT_REASONS, ...RATING_REASONS]) {
			expect(reasonLabel(value)).toBe(label);
		}
		expect(reasonLabel('new_reason' as never)).toBe('new_reason');
	});
});
