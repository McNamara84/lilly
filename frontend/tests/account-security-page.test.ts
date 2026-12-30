import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import SecurityPage from '../src/routes/account/security/+page.svelte';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';
import type { PasskeyList } from '#lib/api/passkeys.js';

const mocks = vi.hoisted(() => ({
	auth: { isLoading: false, isAuthenticated: true, isOfflineSession: false },
	offline: { online: true },
	goto: vi.fn(),
	fetchAuthOptions: vi.fn(),
	startOAuth: vi.fn(),
	password: vi.fn(),
	reauthentication: vi.fn(),
	list: vi.fn(),
	rename: vi.fn(),
	remove: vi.fn(),
	revoke: vi.fn(),
	add: vi.fn(),
	confirm: vi.fn(),
	supported: vi.fn(),
	twoFactor: vi.fn(),
	disableTwoFactor: vi.fn()
}));
vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => `/${path}` }));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mocks.auth }));
vi.mock('#lib/offline/status.svelte.js', () => ({ getOfflineStatus: () => mocks.offline }));
vi.mock('#lib/api/auth.js', () => ({
	fetchAuthOptions: mocks.fetchAuthOptions,
	startOAuth: mocks.startOAuth
}));
vi.mock('#lib/api/account-erasure.js', () => ({ reauthenticateWithPassword: mocks.password }));
vi.mock('#lib/api/collection-transfer.js', () => ({
	fetchReauthenticationOptions: mocks.reauthentication
}));
vi.mock('#lib/api/passkeys.js', () => ({
	fetchPasskeys: mocks.list,
	renamePasskey: mocks.rename,
	deletePasskey: mocks.remove,
	revokeOtherSessions: mocks.revoke
}));
vi.mock('#lib/api/two-factor.js', () => ({
	fetchTwoFactorStatus: mocks.twoFactor,
	disableTwoFactor: mocks.disableTwoFactor
}));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: mocks.supported }));
vi.mock('#lib/passkeys/ceremonies.js', () => ({
	addPasskey: mocks.add,
	confirmWithPasskey: mocks.confirm
}));

const laptop = {
	id: 1,
	name: 'Mein Laptop',
	created_at: '2026-12-01T10:00:00Z',
	last_used_at: '2026-12-20T18:30:00Z'
};
const phone = { id: 2, name: 'Handy', created_at: '2026-12-02T10:00:00Z', last_used_at: null };
const listOf = (passkeys: PasskeyList['passkeys'], other_sign_in_method = true): PasskeyList => ({
	passkeys,
	other_sign_in_method,
	max_passkeys: 20
});
const methods = { recent_authentication: true, password: true, google: false, github: false };

beforeEach(() => {
	vi.resetAllMocks();
	Object.assign(mocks.auth, { isLoading: false, isAuthenticated: true, isOfflineSession: false });
	mocks.offline.online = true;
	mocks.supported.mockReturnValue(true);
	mocks.fetchAuthOptions.mockResolvedValue({ passkeys: true });
	mocks.reauthentication.mockResolvedValue({ ...methods, passkey: true });
	mocks.list.mockResolvedValue(listOf([laptop, phone]));
	mocks.twoFactor.mockResolvedValue({
		enabled: false,
		enabled_at: null,
		recovery_codes_left: 0,
		password_sign_in: true
	});
	HTMLDialogElement.prototype.showModal = function () {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function () {
		this.open = false;
		this.dispatchEvent(new Event('close'));
	};
});
afterEach(() => sessionStorage.clear());

describe('account security page', () => {
	it('sends anonymous visitors to the sign-in', async () => {
		mocks.auth.isAuthenticated = false;
		render(SecurityPage);
		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mocks.list).not.toHaveBeenCalled();
	});

	it('waits for the session check', () => {
		mocks.auth.isLoading = true;
		render(SecurityPage);
		expect(screen.getByText('Passkeys werden geladen …')).toBeInTheDocument();
		expect(mocks.list).not.toHaveBeenCalled();
	});

	it('explains that the settings need a connection', async () => {
		mocks.offline.online = false;
		render(SecurityPage);
		expect(await screen.findByTestId('security-offline')).toBeInTheDocument();
		expect(mocks.list).not.toHaveBeenCalled();
		expect(screen.getByTestId('revoke-sessions')).toBeDisabled();
	});

	it('lists names and dates', async () => {
		render(SecurityPage);
		const [first, second] = await screen.findAllByTestId('passkey-item');
		expect(first).toHaveTextContent(
			/Mein Laptop.*Angelegt am 01\.12\.2026.*verwendet am 20\.12\.2026/s
		);
		expect(second).toHaveTextContent(/Handy.*Noch nicht verwendet/s);
		expect(screen.queryByTestId('security-reauth')).not.toBeInTheDocument();
	});

	it('shows a failure and loads again on request', async () => {
		mocks.list.mockRejectedValueOnce(new PasskeyError('Nicht erreichbar.', 'NETWORK'));
		render(SecurityPage);
		expect(await screen.findByRole('alert')).toHaveTextContent('Nicht erreichbar.');
		await userEvent.click(screen.getByTestId('security-retry'));
		expect(await screen.findAllByTestId('passkey-item')).toHaveLength(2);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('adds a named passkey and shows it', async () => {
		mocks.list.mockResolvedValueOnce(listOf([])).mockResolvedValue(listOf([phone]));
		mocks.add.mockResolvedValue(phone);
		render(SecurityPage);
		expect(await screen.findByTestId('passkeys-empty')).toBeInTheDocument();
		await userEvent.type(screen.getByTestId('passkey-new-name'), ' Handy ');
		await userEvent.click(screen.getByTestId('passkey-add'));
		expect(await screen.findByTestId('passkey-item')).toHaveTextContent('Handy');
		expect(mocks.add).toHaveBeenCalledWith('Handy');
		expect(screen.getByTestId('security-notice')).toHaveTextContent('„Handy“ wurde hinzugefügt');
		expect(screen.getByTestId('passkey-new-name')).toHaveValue('');
		expect(screen.getByTestId('passkey-second-hint')).toBeInTheDocument();
	});

	it('treats a closed dialog as a normal outcome', async () => {
		mocks.add.mockRejectedValue(new PasskeyCancelled());
		render(SecurityPage);
		await screen.findAllByTestId('passkey-item');
		await userEvent.click(screen.getByTestId('passkey-add'));
		expect(await screen.findByTestId('security-notice')).toHaveTextContent('kein Passkey angelegt');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getByTestId('passkey-add')).toBeEnabled();
	});

	it('renames a passkey and returns the focus', async () => {
		mocks.rename.mockResolvedValue({ ...laptop, name: 'Arbeitsrechner' });
		render(SecurityPage);
		await userEvent.click(await screen.findByRole('button', { name: '„Mein Laptop“ umbenennen' }));
		const input = screen.getByTestId('passkey-rename-input');
		expect(input).toHaveFocus();
		await userEvent.clear(input);
		expect(screen.getByTestId('passkey-rename-save')).toBeDisabled();
		await userEvent.type(input, 'Arbeitsrechner ');
		mocks.list.mockResolvedValue(listOf([{ ...laptop, name: 'Arbeitsrechner' }, phone]));
		await userEvent.click(screen.getByTestId('passkey-rename-save'));
		expect(mocks.rename).toHaveBeenCalledWith(1, 'Arbeitsrechner');
		expect(await screen.findByText('Arbeitsrechner')).toBeInTheDocument();
		expect(screen.getByTestId('security-notice')).toHaveTextContent('heißt jetzt „Arbeitsrechner“');
		await waitFor(() =>
			expect(screen.getByRole('button', { name: '„Arbeitsrechner“ umbenennen' })).toHaveFocus()
		);
	});

	it('keeps the old name when renaming is cancelled', async () => {
		render(SecurityPage);
		await userEvent.click(await screen.findByRole('button', { name: '„Handy“ umbenennen' }));
		await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
		expect(screen.getByRole('button', { name: '„Handy“ umbenennen' })).toHaveFocus();
		expect(mocks.rename).not.toHaveBeenCalled();
	});

	it('removes a passkey only after confirmation', async () => {
		render(SecurityPage);
		const remove = await screen.findByRole('button', { name: '„Handy“ entfernen' });
		await userEvent.click(remove);
		const dialog = screen.getByTestId('passkey-remove-dialog');
		expect(dialog).toHaveTextContent('Mit „Handy“ kannst du dich danach nicht mehr');
		await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
		expect(mocks.remove).not.toHaveBeenCalled();

		mocks.list.mockResolvedValue(listOf([laptop]));
		await userEvent.click(remove);
		await userEvent.click(screen.getByTestId('passkey-remove-confirm'));
		await waitFor(() => expect(screen.getAllByTestId('passkey-item')).toHaveLength(1));
		expect(mocks.remove).toHaveBeenCalledWith(2);
		expect(screen.getByTestId('security-notice')).toHaveTextContent('„Handy“ wurde entfernt');
		expect(screen.getByRole('heading', { name: 'Deine Passkeys' })).toHaveFocus();
	});

	it('protects the only way to sign in', async () => {
		mocks.list.mockResolvedValue(listOf([phone], false));
		render(SecurityPage);
		expect(await screen.findByTestId('passkey-remove')).toBeDisabled();
		expect(screen.getByTestId('passkey-remove')).toHaveAccessibleDescription(
			/einzige Anmeldemöglichkeit/
		);
	});

	it('offers no further passkey at the limit', async () => {
		mocks.list.mockResolvedValue({ ...listOf([laptop, phone]), max_passkeys: 2 });
		render(SecurityPage);
		expect(await screen.findByTestId('passkey-limit')).toHaveTextContent('Höchstzahl von 2');
		expect(screen.queryByTestId('passkey-add')).not.toBeInTheDocument();
	});

	it('explains missing support of the browser or the server', async () => {
		mocks.supported.mockReturnValue(false);
		const { unmount } = render(SecurityPage);
		expect(await screen.findByTestId('passkey-unsupported')).toBeInTheDocument();
		expect(screen.queryByTestId('passkey-add')).not.toBeInTheDocument();
		unmount();
		mocks.fetchAuthOptions.mockResolvedValue({ passkeys: false });
		render(SecurityPage);
		expect(await screen.findByTestId('passkeys-disabled')).toBeInTheDocument();
	});

	it('ends the other sessions', async () => {
		render(SecurityPage);
		await screen.findAllByTestId('passkey-item');
		await userEvent.click(screen.getByTestId('revoke-sessions'));
		expect(await screen.findByTestId('security-notice')).toHaveTextContent(
			'Alle anderen Sitzungen wurden beendet.'
		);
		expect(mocks.revoke).toHaveBeenCalledOnce();
	});

	it('asks for a new confirmation when the last one is too old', async () => {
		mocks.add.mockRejectedValue(
			new PasskeyError('Bitte bestätige zuerst deine Anmeldung.', 'RECENT_AUTH_REQUIRED', 403)
		);
		render(SecurityPage);
		await screen.findAllByTestId('passkey-item');
		await userEvent.click(screen.getByTestId('passkey-add'));
		expect(await screen.findByTestId('security-reauth')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte bestätige zuerst');
		expect(screen.getByTestId('passkey-add')).toBeDisabled();
		for (const button of screen.getAllByTestId('passkey-remove')) expect(button).toBeDisabled();
	});
});

describe('reauthentication form', () => {
	beforeEach(() => {
		mocks.reauthentication.mockResolvedValueOnce({
			...methods,
			recent_authentication: false,
			google: true,
			github: true,
			passkey: true
		});
	});

	it('confirms with a passkey and unlocks the changes', async () => {
		render(SecurityPage);
		const confirm = await screen.findByTestId('security-confirm-passkey');
		expect(screen.getByTestId('passkey-add')).toBeDisabled();
		await userEvent.click(confirm);
		expect(await screen.findByText('Deine Anmeldung ist bestätigt.')).toBeInTheDocument();
		expect(screen.queryByTestId('security-reauth')).not.toBeInTheDocument();
		await waitFor(() => expect(screen.getByTestId('passkey-add')).toBeEnabled());
	});

	it.each([
		[new PasskeyCancelled(), 'Die Bestätigung wurde abgebrochen.'],
		[new PasskeyError('Falscher Passkey.'), 'Falscher Passkey.']
	])('allows another attempt after %s', async (cause, message) => {
		mocks.confirm.mockRejectedValue(cause);
		render(SecurityPage);
		await userEvent.click(await screen.findByTestId('security-confirm-passkey'));
		expect(await screen.findByRole('alert')).toHaveTextContent(message);
		expect(screen.getByTestId('security-confirm-passkey')).toBeEnabled();
	});

	it('remembers this page for the return from a provider', async () => {
		mocks.startOAuth.mockResolvedValue('#provider');
		render(SecurityPage);
		await userEvent.click(await screen.findByRole('button', { name: 'Mit GitHub bestätigen' }));
		await waitFor(() => expect(window.location.hash).toBe('#provider'));
		expect(mocks.startOAuth).toHaveBeenCalledWith('github', 'reauth');
		expect(sessionStorage.getItem('lilly-reauth-return')).toBe('account/security');
		window.location.hash = '';
	});

	it('asks for a code only while the second factor is active', async () => {
		mocks.reauthentication.mockReset().mockResolvedValueOnce({
			...methods,
			recent_authentication: false,
			two_factor: true
		});
		mocks.reauthentication.mockResolvedValue({ ...methods, two_factor: true });
		mocks.password
			.mockRejectedValueOnce(new ApiError(401, { code: 'TWO_FACTOR_CODE_INVALID' }))
			.mockResolvedValue(undefined);
		mocks.twoFactor.mockResolvedValue({
			enabled: true,
			enabled_at: '2026-12-20T10:00:00Z',
			recovery_codes_left: 10,
			password_sign_in: true
		});
		render(SecurityPage);
		const submit = await screen.findByTestId('security-confirm-password');
		await userEvent.type(screen.getByLabelText('Aktuelles Passwort'), 'secret');
		expect(submit).toBeDisabled();
		await userEvent.type(screen.getByTestId('two-factor-code'), '123456');
		await userEvent.click(submit);
		expect(mocks.password).toHaveBeenCalledWith('secret', '123456');
		expect(await screen.findByRole('alert')).toHaveTextContent('Dieser Code stimmt nicht');
		await userEvent.type(screen.getByLabelText('Aktuelles Passwort'), 'secret');
		await userEvent.type(screen.getByTestId('two-factor-code'), '654321');
		await userEvent.click(submit);
		expect(await screen.findByText('Deine Anmeldung ist bestätigt.')).toBeInTheDocument();

		mocks.reauthentication.mockResolvedValue({ ...methods, recent_authentication: false });
		await userEvent.click(screen.getByTestId('two-factor-disable'));
		await userEvent.type(screen.getByTestId('two-factor-code'), '111111');
		await userEvent.click(screen.getByTestId('two-factor-change-submit'));
		expect(await screen.findByTestId('security-reauth')).toBeInTheDocument();
		expect(screen.queryByTestId('two-factor-code')).not.toBeInTheDocument();
	});

	it('hides the passkey button in browsers without support', async () => {
		mocks.supported.mockReturnValue(false);
		render(SecurityPage);
		const form = await screen.findByTestId('security-reauth');
		expect(form).toHaveTextContent('Dieser Browser unterstützt keine Passkeys.');
		expect(screen.queryByTestId('security-confirm-passkey')).not.toBeInTheDocument();
		expect(screen.getByTestId('security-confirm-password')).toBeInTheDocument();
	});
});
