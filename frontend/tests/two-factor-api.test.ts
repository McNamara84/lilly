import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/two-factor.js';
import { TwoFactorError, twoFactorErrorMessage } from '#lib/two-factor/errors.js';

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => ({
	ok: status < 400,
	status,
	json: async () => body
});

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('two-factor API client', () => {
	it.each<[string, () => Promise<unknown>, string, string, unknown]>([
		[
			'finishes a sign-in',
			() => api.finishTwoFactorLogin('123456'),
			'POST',
			'/auth/login/two-factor',
			{ code: '123456' }
		],
		['reads the status', () => api.fetchTwoFactorStatus(), 'GET', '/me/two-factor', undefined],
		['starts a setup', () => api.startTwoFactorSetup(), 'POST', '/me/two-factor/setup', {}],
		[
			'starts a replacement',
			() => api.startTwoFactorSetup('123456'),
			'POST',
			'/me/two-factor/setup',
			{ current_code: '123456' }
		],
		[
			'confirms a setup',
			() => api.confirmTwoFactorSetup('123456'),
			'POST',
			'/me/two-factor/confirm',
			{ code: '123456' }
		],
		[
			'renews the recovery codes',
			() => api.renewRecoveryCodes('123456'),
			'POST',
			'/me/two-factor/recovery-codes',
			{ code: '123456' }
		]
	])('%s', async (_, call, method, path, body) => {
		fetchMock.mockResolvedValue(answer({ result: true }));
		await expect(call()).resolves.toEqual({ result: true });
		expect(fetchMock).toHaveBeenCalledWith(`/api/v1${path}`, {
			method,
			credentials: 'same-origin',
			cache: 'no-store',
			...(body === undefined
				? {}
				: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
		});
	});

	it('disables the second factor without reading an empty answer', async () => {
		fetchMock.mockResolvedValue({ ok: true, status: 204 });
		await expect(api.disableTwoFactor('123456')).resolves.toBeUndefined();
	});

	it.each([
		[400, { code: 'TWO_FACTOR_CODE_INVALID' }, 'Dieser Code stimmt nicht'],
		[429, { code: 'RATE_LIMITED', retry_after_seconds: 30 }, 'Bitte warte 30 Sekunden.'],
		[429, {}, 'Bitte warte einen Moment.'],
		[401, {}, 'Deine Sitzung ist abgelaufen.'],
		[500, { error: 'Internal details' }, 'Das hat nicht geklappt.']
	])('explains status %i in plain words', async (status, body, message) => {
		fetchMock.mockResolvedValue(answer(body, status));
		await expect(api.fetchTwoFactorStatus()).rejects.toMatchObject({
			name: 'TwoFactorError',
			status,
			message: expect.stringContaining(message)
		});
	});

	it('explains unreadable answers and a missing connection', async () => {
		fetchMock.mockResolvedValueOnce({
			ok: false,
			status: 502,
			json: async () => Promise.reject(new Error('html'))
		});
		await expect(api.fetchTwoFactorStatus()).rejects.toThrow('Das hat nicht geklappt.');
		fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(api.fetchTwoFactorStatus()).rejects.toMatchObject({ code: 'NETWORK' });
	});
});

describe('twoFactorErrorMessage', () => {
	it('prefers known codes, then the message, then the fallback', () => {
		expect(twoFactorErrorMessage(new TwoFactorError('Eigener Text'))).toBe('Eigener Text');
		expect(
			twoFactorErrorMessage(Object.assign(new Error('raw'), { code: 'TWO_FACTOR_CODE_REQUIRED' }))
		).toContain('Bitte gib zusätzlich einen Code');
		expect(twoFactorErrorMessage(new Error('Passwort falsch'))).toBe('Passwort falsch');
		expect(twoFactorErrorMessage(null, 'Ersatztext')).toBe('Ersatztext');
	});
});
