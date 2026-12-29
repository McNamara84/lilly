import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import RecoverPage from '../src/routes/recover-account/+page.svelte';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';

const token = 'r'.repeat(43);
const strongPassword = 'Harbor-Violet-83-Archive!';
const mocks = vi.hoisted(() => ({
	page: { url: new URL('http://localhost/recover-account') },
	offline: { online: true },
	goto: vi.fn(),
	fetchAuthOptions: vi.fn(),
	password: vi.fn(),
	passkey: vi.fn(),
	supported: vi.fn()
}));
vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => `/${path}` }));
vi.mock('$app/state', () => ({ page: mocks.page }));
vi.mock('#lib/offline/status.svelte.js', () => ({ getOfflineStatus: () => mocks.offline }));
vi.mock('#lib/api/auth.js', () => ({ fetchAuthOptions: mocks.fetchAuthOptions }));
vi.mock('#lib/api/passkeys.js', () => ({ recoverWithPassword: mocks.password }));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: mocks.supported }));
vi.mock('#lib/passkeys/ceremonies.js', () => ({ recoverWithPasskey: mocks.passkey }));

beforeEach(() => {
	vi.resetAllMocks();
	mocks.page.url = new URL(`http://localhost/recover-account?token=${token}`);
	mocks.offline.online = true;
	mocks.supported.mockReturnValue(true);
	mocks.fetchAuthOptions.mockResolvedValue({ passkeys: true });
});

async function enterPassword(password: string, confirmation = password) {
	await userEvent.type(await screen.findByLabelText('Neues Passwort'), password);
	await userEvent.type(screen.getByLabelText('Passwort bestätigen'), confirmation);
	await userEvent.click(screen.getByTestId('recover-password-submit'));
}

const expectSignInPage = () =>
	waitFor(() =>
		expect(mocks.goto.mock.calls).toEqual([
			['/recover-account', { shallow: true, replace: true }],
			['/login?recovered=true']
		])
	);

describe('account recovery page', () => {
	it.each(['', '?token=short', `?token=${'x'.repeat(129)}`])(
		'rejects an incomplete link (%s)',
		(query) => {
			mocks.page.url = new URL(`http://localhost/recover-account${query}`);
			render(RecoverPage);
			expect(screen.getByTestId('missing-recovery-token')).toBeInTheDocument();
			expect(screen.getByRole('link', { name: 'Neuen Link anfordern' })).toHaveAttribute(
				'href',
				'/forgot-password'
			);
			expect(screen.queryByTestId('recover-passkey')).not.toBeInTheDocument();
		}
	);

	it('creates a new passkey and removes the old ones by default', async () => {
		render(RecoverPage);
		await userEvent.click(await screen.findByTestId('recover-passkey'));
		await expectSignInPage();
		expect(mocks.passkey).toHaveBeenCalledWith(token, true);
	});

	it('keeps the old passkeys on request', async () => {
		render(RecoverPage);
		await userEvent.click(await screen.findByLabelText('Alle bisherigen Passkeys entfernen'));
		await userEvent.click(await screen.findByTestId('recover-passkey'));
		await waitFor(() => expect(mocks.passkey).toHaveBeenCalledWith(token, false));
	});

	it('leaves the account untouched when the dialog is closed', async () => {
		mocks.passkey.mockRejectedValue(new PasskeyCancelled());
		render(RecoverPage);
		await userEvent.click(await screen.findByTestId('recover-passkey'));
		expect(await screen.findByTestId('recover-notice')).toHaveTextContent('nichts geändert');
		expect(mocks.goto).not.toHaveBeenCalled();
		expect(screen.getByTestId('recover-passkey')).toBeEnabled();
	});

	it('explains a link that was already used', async () => {
		mocks.passkey.mockRejectedValue(
			new PasskeyError('Der Link ist ungültig.', 'PASSKEY_RECOVERY_INVALID', 400)
		);
		render(RecoverPage);
		await userEvent.click(await screen.findByTestId('recover-passkey'));
		expect(await screen.findByTestId('recover-error')).toHaveTextContent('Der Link ist ungültig.');
	});

	it('sets a password instead', async () => {
		render(RecoverPage);
		await enterPassword(strongPassword);
		await expectSignInPage();
		expect(mocks.password).toHaveBeenCalledWith({
			token,
			password: strongPassword,
			password_confirmation: strongPassword,
			remove_existing: true
		});
	});

	it.each([
		['kurz', 'kurz', /mindestens 8 Zeichen/],
		['password', 'password', /zu schwach/],
		[`${strongPassword}${'x'.repeat(110)}`, 'x', /höchstens 128 Zeichen/],
		[strongPassword, 'anders', /stimmen nicht überein/]
	])('checks the password %s before sending', async (password, confirmation, message) => {
		render(RecoverPage);
		await enterPassword(password, confirmation);
		expect(screen.getByText(message)).toBeInTheDocument();
		expect(mocks.password).not.toHaveBeenCalled();
	});

	it('marks fields the server rejects and lets the user correct them', async () => {
		mocks.password.mockRejectedValue(
			new PasskeyError('Bitte überprüfe die markierten Felder.', undefined, 400, {
				password: 'Zu leicht zu erraten',
				password_confirmation: 'Passt nicht'
			})
		);
		render(RecoverPage);
		await enterPassword(strongPassword);
		expect(await screen.findByText('Zu leicht zu erraten')).toBeInTheDocument();
		expect(screen.getByLabelText('Neues Passwort')).toHaveAttribute('aria-invalid', 'true');
		await userEvent.type(screen.getByLabelText('Neues Passwort'), '!');
		await userEvent.type(screen.getByLabelText('Passwort bestätigen'), '!');
		expect(screen.queryByText('Zu leicht zu erraten')).not.toBeInTheDocument();
		expect(screen.queryByText('Passt nicht')).not.toBeInTheDocument();
	});

	it('leaves the password when passkeys are not available', async () => {
		mocks.supported.mockReturnValue(false);
		render(RecoverPage);
		expect(await screen.findByTestId('recover-passkey')).toBeDisabled();
		expect(screen.getByTestId('passkey-unsupported')).toBeInTheDocument();
		expect(screen.getByTestId('recover-password-submit')).toBeEnabled();
	});

	it('offers a password alone without passkeys, but still removes old ones', async () => {
		let answer: (options: { passkeys: boolean }) => void = () => undefined;
		mocks.fetchAuthOptions.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		render(RecoverPage);
		// Neither way is offered before it is clear which ones exist.
		expect(screen.getByText('Wird geladen …')).toBeInTheDocument();
		expect(screen.queryByTestId('recover-passkey')).not.toBeInTheDocument();
		expect(screen.queryByTestId('recover-password-form')).not.toBeInTheDocument();

		answer({ passkeys: false });
		expect(
			await screen.findByText(
				'Wähle ein neues Passwort. Danach meldest du dich auf allen Geräten neu an.'
			)
		).toBeInTheDocument();
		expect(screen.queryByText('Wird geladen …')).not.toBeInTheDocument();
		expect(screen.getByTestId('recover-password-form')).toBeInTheDocument();
		expect(screen.queryByTestId('recover-passkey')).not.toBeInTheDocument();
		// Otherwise they would work again once the operator turns passkeys on.
		expect(screen.getByLabelText('Alle bisherigen Passkeys entfernen')).toBeChecked();
	});

	it('works without the server options and waits for a connection', async () => {
		mocks.fetchAuthOptions.mockRejectedValue(new Error('offline'));
		mocks.offline.online = false;
		render(RecoverPage);
		expect(screen.getByTestId('offline-unavailable')).toBeInTheDocument();
		expect(await screen.findByTestId('recover-passkey')).toBeDisabled();
		expect(screen.getByTestId('recover-password-submit')).toBeDisabled();
	});
});
