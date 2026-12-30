import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ResetPasswordPage from '../src/routes/reset-password/+page.svelte';

const pageState = vi.hoisted(() => ({
	url: new URL(`http://localhost/reset-password?token=${'a'.repeat(43)}`)
}));

vi.mock('#lib/api/auth.js', () => ({
	confirmPasswordReset: vi.fn()
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/state', () => ({
	page: pageState
}));

describe('Reset Password Page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		pageState.url = new URL(`http://localhost/reset-password?token=${'a'.repeat(43)}`);
		window.history.replaceState({}, '', pageState.url.pathname + pageState.url.search);
	});

	it('leaves the landmark for the main content to the layout', () => {
		render(ResetPasswordPage);
		expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
		expect(screen.queryByRole('main')).not.toBeInTheDocument();
	});

	it('rejects a missing token without rendering the password form', () => {
		pageState.url = new URL('http://localhost/reset-password');
		render(ResetPasswordPage);

		expect(screen.getByRole('alert')).toHaveTextContent(/unvollständig oder ungültig/i);
		expect(screen.queryByTestId('new-password-input')).not.toBeInTheDocument();
		expect(screen.getByRole('link', { name: /Neuen Reset-Link/i })).toHaveAttribute(
			'href',
			'/forgot-password'
		);
	});

	it('shows the strength at once and errors only after sending', async () => {
		const { confirmPasswordReset } = await import('#lib/api/auth.js');
		render(ResetPasswordPage);
		const user = userEvent.setup();
		const password = screen.getByLabelText('Neues Passwort');
		const confirmation = screen.getByLabelText(/Passwort bestätigen/i);

		await user.type(password, 'password');
		await user.tab();
		await user.type(confirmation, 'different password');
		await user.tab();
		expect(screen.getByTestId('password-strength')).toBeInTheDocument();
		expect(password).not.toHaveAttribute('aria-invalid');
		expect(confirmation).not.toHaveAttribute('aria-invalid');

		await user.click(screen.getByTestId('reset-confirm-submit'));
		expect(screen.getByText(/Passwort ist zu schwach/i)).toBeInTheDocument();
		expect(screen.getByText(/Passwörter stimmen nicht überein/i)).toBeInTheDocument();
		expect(password).toHaveFocus();
		expect(confirmPasswordReset).not.toHaveBeenCalled();
	});

	it('only references rendered password descriptions', async () => {
		render(ResetPasswordPage);
		const user = userEvent.setup();
		const password = screen.getByLabelText('Neues Passwort');

		expect(password).not.toHaveAttribute('aria-describedby');

		await user.type(password, 'password');
		expect(password).toHaveAttribute('aria-describedby', 'reset-password-strength');
		expect(document.getElementById('reset-password-strength')).toBeInTheDocument();

		await user.clear(password);
		await user.click(screen.getByTestId('reset-confirm-submit'));
		expect(password).toHaveAttribute('aria-describedby', 'new-password-error');
		expect(document.getElementById('reset-password-strength')).not.toBeInTheDocument();
		expect(document.getElementById('new-password-error')).toBeInTheDocument();
	});

	it('submits a valid password and removes the token from browser history', async () => {
		const { confirmPasswordReset } = await import('#lib/api/auth.js');
		const { goto } = await import('$app/navigation');
		vi.mocked(confirmPasswordReset).mockResolvedValue({ message: 'success' });
		render(ResetPasswordPage);
		const user = userEvent.setup();
		const strongPassword = 'correct horse battery staple 2049!';

		await user.type(screen.getByLabelText('Neues Passwort'), strongPassword);
		await user.type(screen.getByLabelText(/Passwort bestätigen/i), strongPassword);
		await user.click(screen.getByRole('button', { name: /Passwort ändern/i }));

		expect(confirmPasswordReset).toHaveBeenCalledWith({
			token: 'a'.repeat(43),
			password: strongPassword,
			password_confirmation: strongPassword
		});
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/login?reset=true'));
		expect(goto).toHaveBeenNthCalledWith(1, '/reset-password', { shallow: true, replace: true });
	});

	it('maps invalid token, field and rate-limit errors', async () => {
		const { confirmPasswordReset } = await import('#lib/api/auth.js');
		const user = userEvent.setup();
		const strongPassword = 'correct horse battery staple 2049!';
		let view = render(ResetPasswordPage);
		await user.click(screen.getByLabelText('Neues Passwort'));
		await user.paste(strongPassword);
		await user.type(screen.getByLabelText(/Passwort bestätigen/i), strongPassword);

		vi.mocked(confirmPasswordReset).mockRejectedValueOnce(
			new ApiError(400, { code: 'PASSWORD_RESET_TOKEN_INVALID' })
		);
		await user.click(screen.getByRole('button', { name: /Passwort ändern/i }));
		expect(await screen.findByRole('alert')).toHaveTextContent(/ungültig, abgelaufen/i);

		view.unmount();
		view = render(ResetPasswordPage);
		await user.click(screen.getByLabelText('Neues Passwort'));
		await user.paste(strongPassword);
		await user.type(screen.getByLabelText(/Passwort bestätigen/i), strongPassword);
		vi.mocked(confirmPasswordReset).mockRejectedValueOnce(
			new ApiError(400, { fields: { password: 'Server password error' } })
		);
		await user.click(screen.getByRole('button', { name: /Passwort ändern/i }));
		expect(await screen.findByText('Bitte prüfe diese Angabe.')).toBeInTheDocument();
		expect(screen.getByLabelText('Neues Passwort')).toHaveFocus();

		view.unmount();
		view = render(ResetPasswordPage);
		await user.click(screen.getByLabelText('Neues Passwort'));
		await user.paste(strongPassword);
		await user.type(screen.getByLabelText(/Passwort bestätigen/i), strongPassword);
		vi.mocked(confirmPasswordReset).mockRejectedValueOnce(
			new ApiError(429, { retry_after_seconds: 33 })
		);
		await user.click(screen.getByRole('button', { name: /Passwort ändern/i }));
		expect(await screen.findByRole('alert')).toHaveTextContent(/33 Sekunden/i);
		view.unmount();
	});
});
