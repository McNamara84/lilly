import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendFeedback, type Feedback } from '#lib/api/feedback.js';

const refreshToken = vi.hoisted(() => vi.fn());
vi.mock('#lib/api/auth.js', () => ({ refreshToken }));

const fetchMock = vi.fn();
const answer = (status: number, body: unknown = {}) => ({
	ok: status < 400,
	status,
	json: async () => body
});
const feedback: Feedback = {
	submission_id: '0b7f3f0e-6c0b-4f4e-9a56-3f1a5e1f5f10',
	message: 'Die Suche ist toll',
	category: 'idea',
	route: '/series/[slug]',
	app_version: '1.0.0a',
	contact_email: null,
	reply_to_account: true,
	website: ''
};

beforeEach(() => {
	fetchMock.mockReset();
	refreshToken.mockReset().mockResolvedValue(undefined);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('feedback API client', () => {
	it('sends the message to LILLY itself', async () => {
		fetchMock.mockResolvedValue(answer(202));
		await sendFeedback(feedback);
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/v1/feedback', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			credentials: 'same-origin',
			cache: 'no-store',
			body: JSON.stringify(feedback)
		});
	});

	it('renews an expired session once and repeats the same message', async () => {
		fetchMock.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(202));
		await sendFeedback(feedback);
		expect(refreshToken).toHaveBeenCalledOnce();
		expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0]);

		refreshToken.mockRejectedValue(new Error('expired'));
		fetchMock.mockReset().mockResolvedValue(answer(401));
		await expect(sendFeedback(feedback)).rejects.toThrow('Deine Anmeldung ist abgelaufen.');
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it.each([
		[400, { fields: { message: 'x' } }, 'Bitte prüfe deine Eingaben.'],
		[429, { retry_after_seconds: 1800 }, 'Bitte warte 30 Minuten.'],
		[429, {}, 'Bitte warte eine Minute.'],
		[503, { error: 'internal' }, 'Bitte versuche es später erneut.']
	])('explains status %i without technical details', async (status, body, message) => {
		fetchMock.mockResolvedValue(answer(status, body));
		await expect(sendFeedback(feedback)).rejects.toMatchObject({
			status,
			message: expect.stringContaining(message),
			fields: (body as { fields?: unknown }).fields
		});
	});

	it('explains a missing connection and an unreadable answer', async () => {
		fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(sendFeedback(feedback)).rejects.toThrow('LILLY ist gerade nicht erreichbar.');
		fetchMock.mockResolvedValueOnce({
			ok: false,
			status: 502,
			json: async () => Promise.reject(new Error('html'))
		});
		await expect(sendFeedback(feedback)).rejects.toThrow('konnte gerade nicht gesendet werden');
	});
});
