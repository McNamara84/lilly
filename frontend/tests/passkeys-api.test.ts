import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '#lib/api/passkeys.js';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';
import { authenticationJson, registrationJson } from './fixtures/passkeys';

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

const person = {
	display_name: 'Sammler',
	email: 'sammler@example.test',
	privacy_consent: true,
	privacy_policy_version: 'test-v1'
};
const recovery = {
	token: 't',
	password: 'p',
	password_confirmation: 'p',
	remove_existing: true
};

describe('passkey API client', () => {
	it.each<[string, () => Promise<unknown>, string, string, unknown]>([
		[
			'starts a registration',
			() => api.startPasskeyRegistration(person),
			'POST',
			'/auth/passkeys/register/start',
			person
		],
		[
			'finishes a registration',
			() => api.finishPasskeyRegistration('c', registrationJson),
			'POST',
			'/auth/passkeys/register/finish',
			{ ceremony_id: 'c', credential: registrationJson }
		],
		[
			'starts a sign-in without naming an account',
			() => api.startPasskeyLogin(),
			'POST',
			'/auth/passkeys/login/start',
			undefined
		],
		[
			'finishes a sign-in',
			() => api.finishPasskeyLogin('c', authenticationJson),
			'POST',
			'/auth/passkeys/login/finish',
			{ ceremony_id: 'c', credential: authenticationJson }
		],
		[
			'starts a reauthentication',
			() => api.startPasskeyReauthentication(),
			'POST',
			'/auth/reauth/passkey/start',
			undefined
		],
		[
			'finishes a reauthentication',
			() => api.finishPasskeyReauthentication('c', authenticationJson),
			'POST',
			'/auth/reauth/passkey/finish',
			{ ceremony_id: 'c', credential: authenticationJson }
		],
		[
			'starts a recovery',
			() => api.startPasskeyRecovery('token'),
			'POST',
			'/auth/passkeys/recovery/start',
			{ token: 'token' }
		],
		[
			'finishes a recovery',
			() => api.finishPasskeyRecovery('c', registrationJson, false),
			'POST',
			'/auth/passkeys/recovery/finish',
			{ ceremony_id: 'c', credential: registrationJson, remove_existing: false }
		],
		[
			'recovers with a password',
			() => api.recoverWithPassword(recovery),
			'POST',
			'/auth/passkeys/recovery/password',
			recovery
		],
		['lists passkeys', () => api.fetchPasskeys(), 'GET', '/me/passkeys', undefined],
		[
			'starts adding a passkey',
			() => api.startPasskeyAddition(),
			'POST',
			'/me/passkeys/start',
			undefined
		],
		[
			'finishes adding a named passkey',
			() => api.finishPasskeyAddition('c', registrationJson, 'Handy'),
			'POST',
			'/me/passkeys/finish',
			{ ceremony_id: 'c', credential: registrationJson, name: 'Handy' }
		],
		[
			'leaves the name to the server if there is none',
			() => api.finishPasskeyAddition('c', registrationJson),
			'POST',
			'/me/passkeys/finish',
			{ ceremony_id: 'c', credential: registrationJson }
		],
		[
			'renames a passkey',
			() => api.renamePasskey(3, 'Laptop'),
			'PATCH',
			'/me/passkeys/3',
			{ name: 'Laptop' }
		],
		[
			'ends other sessions',
			() => api.revokeOtherSessions(),
			'POST',
			'/me/sessions/revoke-others',
			undefined
		]
	])('%s', async (_name, call, method, path, body) => {
		fetchMock.mockResolvedValue(answer({ result: true }));
		expect(await call()).toEqual({ result: true });
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(`/api/v1${path}`);
		expect(init).toMatchObject({ method, credentials: 'same-origin', cache: 'no-store' });
		expect(init.body === undefined ? undefined : JSON.parse(init.body)).toEqual(body);
		expect(init.headers).toEqual(
			body === undefined ? undefined : { 'Content-Type': 'application/json' }
		);
	});

	it('does not read a body after deleting', async () => {
		fetchMock.mockResolvedValue({
			ok: true,
			status: 204,
			json: vi.fn().mockRejectedValue('empty')
		});
		await expect(api.deletePasskey(4)).resolves.toBeUndefined();
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/v1/me/passkeys/4',
			expect.objectContaining({ method: 'DELETE' })
		);
	});

	it.each([
		[{ code: 'PASSKEY_LIMIT_REACHED', error: 'english' }, 409, /Höchstzahl/],
		[{ code: 'LAST_SIGN_IN_METHOD', error: 'english' }, 409, /einzige Anmeldemöglichkeit/],
		[{ code: 'UNKNOWN', error: 'english' }, 400, /nicht geklappt/],
		[{ error: 'english' }, 401, /Sitzung ist abgelaufen/],
		[{ error: 'english' }, 404, /nicht gefunden/],
		[{ error: 'english', fields: { email: 'x' } }, 400, /markierten Felder/],
		[{ code: 'RATE_LIMITED', retry_after_seconds: 42 }, 429, /42 Sekunden/],
		[{ code: 'RATE_LIMITED' }, 429, /einen Moment/]
	])('explains %j in German', async (body, status, message) => {
		fetchMock.mockResolvedValue(answer(body, status));
		const error = await api.fetchPasskeys().catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(PasskeyError);
		expect((error as PasskeyError).message).toMatch(message);
		expect(error).toMatchObject({ status, code: (body as { code?: string }).code });
	});

	it('copes with proxies that answer without JSON', async () => {
		fetchMock.mockResolvedValue({
			ok: false,
			status: 502,
			json: async () => {
				throw new SyntaxError('html');
			}
		});
		await expect(api.fetchPasskeys()).rejects.toThrow(/nicht geklappt/);
	});

	it('reports a lost connection and passes on an abort', async () => {
		fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await expect(api.fetchPasskeys()).rejects.toThrow(/nicht erreichbar/);
		const { signal } = new AbortController();
		fetchMock.mockRejectedValueOnce(new DOMException('', 'AbortError'));
		await expect(api.startPasskeyLogin(signal)).rejects.toBeInstanceOf(PasskeyCancelled);
		expect(fetchMock.mock.calls[1][1].signal).toBe(signal);
	});
});
