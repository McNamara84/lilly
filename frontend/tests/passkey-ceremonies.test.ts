import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	addPasskey,
	confirmWithPasskey,
	offerPasskeyAutofill,
	recoverWithPasskey,
	registerWithPasskey,
	signInWithPasskey
} from '#lib/passkeys/ceremonies.js';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';
import {
	authenticationJson,
	createdCredential,
	creationOptions,
	installPasskeySupport,
	receivedCredential,
	registrationJson,
	removePasskeySupport,
	requestOptions
} from './fixtures/passkeys';

const api = vi.hoisted(() => ({
	startPasskeyRegistration: vi.fn(),
	finishPasskeyRegistration: vi.fn(),
	startPasskeyLogin: vi.fn(),
	finishPasskeyLogin: vi.fn(),
	startPasskeyReauthentication: vi.fn(),
	finishPasskeyReauthentication: vi.fn(),
	startPasskeyRecovery: vi.fn(),
	finishPasskeyRecovery: vi.fn(),
	startPasskeyAddition: vi.fn(),
	finishPasskeyAddition: vi.fn()
}));
vi.mock('#lib/api/passkeys.js', () => api);

const creation = { ceremony_id: 'c1', expires_in_seconds: 600, public_key: creationOptions };
const request = { ceremony_id: 'c2', expires_in_seconds: 600, public_key: requestOptions };
const rejected = () => new PasskeyError('session', undefined, 401);
let browser: ReturnType<typeof installPasskeySupport>;
let visibility: DocumentVisibilityState;

beforeEach(() => {
	vi.resetAllMocks();
	browser = installPasskeySupport({ autofill: true });
	browser.create.mockResolvedValue(createdCredential());
	browser.get.mockResolvedValue(receivedCredential());
	visibility = 'visible';
	vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
	for (const start of [
		api.startPasskeyRegistration,
		api.startPasskeyRecovery,
		api.startPasskeyAddition
	])
		start.mockResolvedValue(creation);
	for (const start of [api.startPasskeyLogin, api.startPasskeyReauthentication])
		start.mockResolvedValue(request);
});
afterEach(() => {
	vi.useRealTimers();
	removePasskeySupport();
	vi.restoreAllMocks();
});

describe('passkey ceremonies', () => {
	it('registers a new account', async () => {
		const person = {
			display_name: 'Sammler',
			email: 'sammler@example.test',
			privacy_consent: true,
			privacy_policy_version: 'v1'
		};
		await registerWithPasskey(person);
		expect(api.startPasskeyRegistration).toHaveBeenCalledWith(person);
		expect(api.finishPasskeyRegistration).toHaveBeenCalledWith('c1', registrationJson);
	});

	it('adds a passkey and leaves out an empty name', async () => {
		api.finishPasskeyAddition.mockResolvedValue({ id: 1 });
		expect(await addPasskey('Handy')).toEqual({ id: 1 });
		await addPasskey('');
		expect(api.finishPasskeyAddition.mock.calls).toEqual([
			['c1', registrationJson, 'Handy'],
			['c1', registrationJson, undefined]
		]);
	});

	it('recovers an account', async () => {
		await recoverWithPasskey('token', true);
		expect(api.startPasskeyRecovery).toHaveBeenCalledWith('token');
		expect(api.finishPasskeyRecovery).toHaveBeenCalledWith('c1', registrationJson, true);
	});

	it('signs in', async () => {
		api.finishPasskeyLogin.mockResolvedValue({ message: 'ok' });
		expect(await signInWithPasskey()).toEqual({ message: 'ok' });
		expect(api.finishPasskeyLogin).toHaveBeenCalledWith('c2', authenticationJson);
	});

	it('explains an unknown passkey and keeps other failures', async () => {
		api.finishPasskeyLogin.mockRejectedValueOnce(rejected());
		await expect(signInWithPasskey()).rejects.toThrow(/gehört zu keinem LILLY-Konto/);
		const unverified = new PasskeyError('mail', 'EMAIL_NOT_VERIFIED', 403);
		api.finishPasskeyLogin.mockRejectedValueOnce(unverified);
		await expect(signInWithPasskey()).rejects.toBe(unverified);
	});

	it('confirms the current session', async () => {
		await confirmWithPasskey();
		expect(api.finishPasskeyReauthentication).toHaveBeenCalledWith('c2', authenticationJson);
		api.finishPasskeyReauthentication.mockRejectedValueOnce(rejected());
		await expect(confirmWithPasskey()).rejects.toThrow(/nicht bestätigt werden/);
		const expired = new PasskeyError('expired', 'PASSKEY_CEREMONY_INVALID', 400);
		api.finishPasskeyReauthentication.mockRejectedValueOnce(expired);
		await expect(confirmWithPasskey()).rejects.toBe(expired);
	});

	it('sends nothing to the server after a cancelled dialog', async () => {
		browser.get.mockRejectedValue(new DOMException('', 'NotAllowedError'));
		await expect(signInWithPasskey()).rejects.toBeInstanceOf(PasskeyCancelled);
		expect(api.finishPasskeyLogin).not.toHaveBeenCalled();
	});
});

describe('passkeys in the autofill list', () => {
	/** A request that waits until it is aborted, like the browser does. */
	const waitForAbort = ({ signal }: { signal: AbortSignal }) =>
		new Promise((_, reject) => {
			signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
		});

	it('stays silent without browser support', async () => {
		browser.isConditionalMediationAvailable.mockResolvedValue(false);
		expect(await offerPasskeyAutofill(new AbortController().signal)).toBeNull();
		expect(api.startPasskeyLogin).not.toHaveBeenCalled();
	});

	it('signs in with the passkey the user picked', async () => {
		api.finishPasskeyLogin.mockResolvedValue({ message: 'ok' });
		expect(await offerPasskeyAutofill(new AbortController().signal)).toEqual({ message: 'ok' });
		expect(browser.get.mock.calls[0][0].mediation).toBe('conditional');
	});

	it('reports a picked passkey that the server rejects', async () => {
		api.finishPasskeyLogin.mockRejectedValue(rejected());
		await expect(offerPasskeyAutofill(new AbortController().signal)).rejects.toThrow(
			/gehört zu keinem LILLY-Konto/
		);
	});

	it('ends silently if the offer cannot be prepared or is stopped', async () => {
		api.startPasskeyLogin.mockRejectedValueOnce(new PasskeyError('limit', 'RATE_LIMITED', 429));
		expect(await offerPasskeyAutofill(new AbortController().signal)).toBeNull();

		browser.get.mockImplementation(waitForAbort);
		const controller = new AbortController();
		const offer = offerPasskeyAutofill(controller.signal);
		await vi.waitFor(() => expect(browser.get).toHaveBeenCalled());
		controller.abort();
		expect(await offer).toBeNull();
		expect(await offerPasskeyAutofill(controller.signal)).toBeNull();
		expect(api.finishPasskeyLogin).not.toHaveBeenCalled();
	});

	it('renews the challenge before it expires, but only in a visible tab', async () => {
		vi.useFakeTimers();
		browser.get.mockImplementation(waitForAbort);
		const controller = new AbortController();
		const offer = offerPasskeyAutofill(controller.signal);
		await vi.advanceTimersByTimeAsync(479_000);
		expect(api.startPasskeyLogin).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(api.startPasskeyLogin).toHaveBeenCalledTimes(2);

		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(3_600_000);
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(0);
		expect(api.startPasskeyLogin).toHaveBeenCalledTimes(2);
		visibility = 'visible';
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(0);
		expect(api.startPasskeyLogin).toHaveBeenCalledTimes(3);

		visibility = 'hidden';
		await vi.advanceTimersByTimeAsync(480_000);
		controller.abort();
		expect(await offer).toBeNull();
		visibility = 'visible';
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(0);
		expect(api.startPasskeyLogin).toHaveBeenCalledTimes(3);
	});
});
