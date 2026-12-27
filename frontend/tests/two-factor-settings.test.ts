import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import TwoFactorSettings from '#lib/components/auth/TwoFactorSettings.svelte';
import { TwoFactorError } from '#lib/two-factor/errors.js';

const api = vi.hoisted(() => ({
	fetchTwoFactorStatus: vi.fn(),
	startTwoFactorSetup: vi.fn(),
	confirmTwoFactorSetup: vi.fn(),
	renewRecoveryCodes: vi.fn(),
	disableTwoFactor: vi.fn()
}));
vi.mock('#lib/api/two-factor.js', () => api);

const off = { enabled: false, enabled_at: null, recovery_codes_left: 0, password_sign_in: true };
const on = { ...off, enabled: true, enabled_at: '2026-12-20T10:00:00Z', recovery_codes_left: 10 };
const setup = {
	secret: 'ABCDEFGHIJ',
	otpauth_uri: 'otpauth://totp/LILLY:sammler?secret=ABCDEFGHIJ',
	qr_code: { size: 29, path: 'M4 4h1v1h-1z' },
	expires_in_seconds: 600
};
const codes = ['AAAA-BBBB-CCCC-DDDD', 'EEEE-FFFF-GGGG-HHHH'];
const onreauthenticate = vi.fn();
const onchanged = vi.fn();
const show = (props = {}) =>
	render(TwoFactorSettings, {
		confirmed: true,
		unavailable: false,
		onreauthenticate,
		onchanged,
		...props
	});
const enterCode = (code = '123456') => userEvent.type(screen.getByTestId('two-factor-code'), code);

const stubClipboard = (writeText: unknown) =>
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

beforeEach(() => {
	vi.resetAllMocks();
	api.fetchTwoFactorStatus.mockResolvedValue(on);
	api.startTwoFactorSetup.mockResolvedValue(setup);
	api.confirmTwoFactorSetup.mockResolvedValue({ recovery_codes: codes });
	api.renewRecoveryCodes.mockResolvedValue({ recovery_codes: codes });
	api.disableTwoFactor.mockResolvedValue(undefined);
});

describe('two-factor settings', () => {
	it('is enabled only after the new app proved a code and shows the recovery codes once', async () => {
		api.fetchTwoFactorStatus.mockResolvedValueOnce(off);
		const writeText = vi.fn().mockResolvedValue(undefined);
		show();
		await userEvent.click(await screen.findByTestId('two-factor-enable'));
		expect(await screen.findByRole('img', { name: /QR-Code/ })).toBeInTheDocument();
		expect(screen.getByTestId('two-factor-secret')).toHaveTextContent('ABCD EFGH IJ');
		expect(screen.getByTestId('two-factor-app-link')).toHaveAttribute('href', setup.otpauth_uri);
		expect(screen.getByTestId('two-factor-code')).toHaveFocus();
		expect(screen.queryByTestId('two-factor-toggle-recovery')).not.toBeInTheDocument();
		expect(screen.getByTestId('two-factor-confirm')).toBeDisabled();
		await enterCode();
		await userEvent.click(screen.getByTestId('two-factor-confirm'));

		expect(await screen.findByTestId('recovery-code-list')).toHaveTextContent(codes[1]);
		expect(api.confirmTwoFactorSetup).toHaveBeenCalledWith('123456');
		expect(onchanged).toHaveBeenCalledOnce();
		expect(screen.getByText('Deine Wiederherstellungscodes')).toHaveFocus();
		stubClipboard(writeText);
		await userEvent.click(screen.getByTestId('recovery-codes-copy'));
		expect(writeText).toHaveBeenCalledWith(codes.join('\n'));
		expect(screen.getByTestId('two-factor-notice')).toHaveTextContent('Zwischenablage');
		await userEvent.click(screen.getByTestId('recovery-codes-saved'));
		expect(screen.queryByText(codes[0])).not.toBeInTheDocument();
		expect(screen.getByTestId('two-factor-status')).toHaveTextContent(
			/Eingeschaltet seit 20\.12\.2026.*Wiederherstellungscodes: 10/s
		);
	});

	it('explains how to copy where the clipboard is not available', async () => {
		show();
		await userEvent.click(await screen.findByTestId('two-factor-renew'));
		await enterCode();
		await userEvent.click(screen.getByTestId('two-factor-change-submit'));
		await screen.findByTestId('recovery-codes');
		stubClipboard(vi.fn().mockRejectedValue(new Error('denied')));
		await userEvent.click(screen.getByTestId('recovery-codes-copy'));
		expect(screen.getByTestId('two-factor-notice')).toHaveTextContent('kopiere sie selbst');
	});

	it('keeps the setup open after a wrong code and starts over when it expired', async () => {
		api.fetchTwoFactorStatus.mockResolvedValue(off);
		api.confirmTwoFactorSetup
			.mockRejectedValueOnce(new TwoFactorError('Falscher Code', 'TWO_FACTOR_CODE_INVALID'))
			.mockRejectedValueOnce(new TwoFactorError('Abgelaufen', 'TWO_FACTOR_SETUP_INVALID'));
		show();
		await userEvent.click(await screen.findByTestId('two-factor-enable'));
		await enterCode();
		await userEvent.click(screen.getByTestId('two-factor-confirm'));
		expect(await screen.findByTestId('two-factor-error')).toHaveTextContent('Falscher Code');
		expect(screen.getByTestId('two-factor-code')).toHaveValue('');
		expect(screen.getByTestId('two-factor-code')).toHaveFocus();
		await enterCode();
		await userEvent.click(screen.getByTestId('two-factor-confirm'));
		expect(await screen.findByTestId('two-factor-enable')).toBeEnabled();
		expect(screen.getByTestId('two-factor-error')).toHaveTextContent('Abgelaufen');
		expect(onchanged).not.toHaveBeenCalled();
	});

	it('replaces the app after a code of the old one', async () => {
		show();
		await userEvent.click(await screen.findByTestId('two-factor-replace'));
		await enterCode('654321');
		await userEvent.click(screen.getByTestId('two-factor-change-submit'));
		expect(await screen.findByTestId('two-factor-setup')).toBeInTheDocument();
		expect(api.startTwoFactorSetup).toHaveBeenCalledWith('654321');
		await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
		expect(screen.getByTestId('two-factor-status')).toHaveTextContent('Eingeschaltet');
		expect(screen.getByRole('heading', { name: 'Zwei-Faktor-Anmeldung' })).toHaveFocus();
	});

	it('is switched off with a recovery code', async () => {
		show();
		await userEvent.click(await screen.findByTestId('two-factor-disable'));
		await userEvent.click(screen.getByTestId('two-factor-toggle-recovery'));
		expect(screen.getByLabelText('Wiederherstellungscode')).toHaveFocus();
		await enterCode(codes[0]);
		api.fetchTwoFactorStatus.mockResolvedValue(off);
		await userEvent.click(screen.getByTestId('two-factor-change-submit'));
		await waitFor(() =>
			expect(screen.getByTestId('two-factor-notice')).toHaveTextContent('ist ausgeschaltet')
		);
		expect(api.disableTwoFactor).toHaveBeenCalledWith(codes[0]);
		expect(onchanged).toHaveBeenCalledOnce();
		expect(screen.getByTestId('two-factor-enable')).toBeInTheDocument();
	});

	it('asks for a new sign-in confirmation when it is too old', async () => {
		api.disableTwoFactor.mockRejectedValue(
			new TwoFactorError('Bitte bestätige zuerst deine Anmeldung.', 'RECENT_AUTH_REQUIRED')
		);
		show();
		await userEvent.click(await screen.findByTestId('two-factor-disable'));
		await enterCode();
		await userEvent.click(screen.getByTestId('two-factor-change-submit'));
		await waitFor(() => expect(onreauthenticate).toHaveBeenCalledOnce());
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte bestätige zuerst');
	});

	it('locks changes without a recent sign-in and warns about few codes', async () => {
		api.fetchTwoFactorStatus.mockResolvedValue({ ...on, recovery_codes_left: 2 });
		show({ confirmed: false });
		expect(await screen.findByTestId('recovery-codes-low')).toBeInTheDocument();
		for (const name of ['replace', 'renew', 'disable'])
			expect(screen.getByTestId(`two-factor-${name}`)).toBeDisabled();
	});

	it('is not offered to accounts without a password', async () => {
		api.fetchTwoFactorStatus.mockResolvedValue({ ...off, password_sign_in: false });
		show();
		expect(await screen.findByTestId('two-factor-no-password')).toBeInTheDocument();
		expect(screen.queryByTestId('two-factor-enable')).not.toBeInTheDocument();
	});

	it('loads again after a failure and not at all without a connection', async () => {
		const { unmount } = show({ unavailable: true });
		expect(api.fetchTwoFactorStatus).not.toHaveBeenCalled();
		unmount();
		api.fetchTwoFactorStatus.mockRejectedValueOnce(TwoFactorError.offline());
		show();
		await userEvent.click(await screen.findByTestId('two-factor-retry'));
		expect(await screen.findByTestId('two-factor-status')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});
