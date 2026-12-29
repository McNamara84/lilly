import { tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import LoginPage from '../src/routes/login/+page.svelte';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';
import { TwoFactorError } from '#lib/two-factor/errors.js';
import { rememberOAuthReturn, takeOAuthReturn } from '#lib/utils/sign-in-return.js';

/** Reactive like the real store, so that the pages notice a new session. */
const session = new SvelteMap([
	['isLoading', false],
	['isAuthenticated', false]
]);
const authState = {
	get isLoading() {
		return session.get('isLoading');
	},
	get isAuthenticated() {
		return session.get('isAuthenticated');
	}
};

const pageState = vi.hoisted(() => ({
	url: new URL('http://localhost/login')
}));

// Mock the API module
vi.mock('#lib/api/auth.js', () => ({
	login: vi.fn(),
	resendVerification: vi.fn(),
	fetchAuthOptions: vi.fn(),
	startOAuth: vi.fn()
}));

// Mock SvelteKit modules
vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

// Mock $app/state
vi.mock('$app/state', () => ({
	page: pageState
}));

// Mock auth store
vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => authState,
	initAuth: vi.fn(),
	deactivateAccountLocally: vi.fn().mockResolvedValue(undefined)
}));

const passkeys = vi.hoisted(() => ({
	supported: vi.fn(),
	signIn: vi.fn(),
	offer: vi.fn(),
	register: vi.fn()
}));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: passkeys.supported }));
vi.mock('#lib/passkeys/ceremonies.js', () => ({
	signInWithPasskey: passkeys.signIn,
	offerPasskeyAutofill: passkeys.offer,
	registerWithPasskey: passkeys.register
}));

const twoFactor = vi.hoisted(() => ({ finishTwoFactorLogin: vi.fn() }));
vi.mock('#lib/api/two-factor.js', () => twoFactor);

/** Whether the elements appear on the page in this order. */
function expectOrder(...elements: HTMLElement[]) {
	for (const [index, element] of elements.slice(1).entries())
		expect(
			elements[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
}

describe('Login Page', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		passkeys.supported.mockReturnValue(true);
		passkeys.offer.mockResolvedValue(null);
		pageState.url = new URL('http://localhost/login');
		window.history.replaceState({}, '', '/login');
		sessionStorage.clear();
		session.set('isLoading', false);
		session.set('isAuthenticated', false);
		const { initAuth } = await import('#lib/stores/auth.svelte.js');
		vi.mocked(initAuth).mockImplementation(async () => {
			session.set('isAuthenticated', true);
		});
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v1', url: '/privacy' },
			oauth: { google: false, github: false },
			passkeys: false
		});
	});

	it('renders the login form with all elements', () => {
		render(LoginPage);

		expect(screen.getByRole('heading', { name: /LILLY/i })).toBeInTheDocument();
		expect(screen.getByLabelText(/e-mail/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/passwort/i)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /^anmelden$/i })).toBeInTheDocument();
	});

	const options = (methods: { google?: boolean; github?: boolean; passkeys?: boolean }) => ({
		privacy_policy: { version: 'test-v1', url: '/privacy' },
		oauth: { google: methods.google ?? false, github: methods.github ?? false },
		passkeys: methods.passkeys ?? false
	});

	it('keeps the form and its links in place while the sign-in methods are loading', async () => {
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		let answer: (value: ReturnType<typeof options>) => void = () => undefined;
		vi.mocked(fetchAuthOptions).mockReturnValue(new Promise((resolve) => (answer = resolve)));
		render(LoginPage);
		expect(screen.queryByTestId('sign-in-methods')).not.toBeInTheDocument();
		// The notes would jump down as soon as the methods appear.
		expect(screen.queryByTestId('release-notes')).not.toBeInTheDocument();

		answer(options({ google: true, passkeys: true }));
		expect(await screen.findByTestId('release-notes')).toHaveTextContent('Initiale Alpha-Version');
		expectOrder(
			screen.getByTestId('login-form'),
			screen.getByRole('link', { name: 'Passwort vergessen?' }),
			screen.getByRole('link', { name: 'Registrieren' }),
			screen.getByTestId('sign-in-methods'),
			screen.getByTestId('release-notes')
		);
	});

	it('signs in with a password when the methods cannot be loaded', async () => {
		const { fetchAuthOptions, login } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockRejectedValue(new Error('offline'));
		vi.mocked(login).mockResolvedValue({ message: 'ok', two_factor_required: false });
		render(LoginPage);
		expect(await screen.findByTestId('release-notes')).toBeInTheDocument();
		expect(screen.queryByTestId('sign-in-methods')).not.toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();

		await userEvent.type(screen.getByLabelText(/e-mail/i), 'demo@lilly.app');
		await userEvent.type(screen.getByLabelText(/passwort/i), 'demo1234{Enter}');
		expect(login).toHaveBeenCalledOnce();
	});

	it.each(['', '?reset=true'])('does not mention passkeys without them (%s)', async (query) => {
		pageState.url = new URL(`http://localhost/login${query}`);
		const { container } = render(LoginPage);
		(await screen.findByTestId('release-notes')).remove();
		expect(container).not.toHaveTextContent(/passkey/i);
	});

	it('enables configured providers and starts OAuth login', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue(options({ google: true }));
		vi.mocked(startOAuth).mockReturnValue(new Promise(() => {}));
		render(LoginPage);
		const google = await screen.findByTestId('oauth-google');

		await userEvent.setup().click(google);

		expect(startOAuth).toHaveBeenCalledWith('google', 'login');
		expect(screen.getByText('Weiterleitung …')).toBeInTheDocument();
		expect(screen.queryByTestId('oauth-github')).not.toBeInTheDocument();
	});

	it('starts a configured GitHub login', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v1', url: '/privacy' },
			oauth: { google: false, github: true },
			passkeys: false
		});
		vi.mocked(startOAuth).mockReturnValue(new Promise(() => {}));
		render(LoginPage);
		const github = await screen.findByTestId('oauth-github');

		await userEvent.setup().click(github);

		expect(startOAuth).toHaveBeenCalledWith('github', 'login');
		expect(screen.getByText('Weiterleitung …')).toBeInTheDocument();
	});

	it('reports OAuth startup errors and resets the loading state', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue(options({ google: true }));
		vi.mocked(startOAuth).mockRejectedValue(new Error('OAuth-Start fehlgeschlagen'));
		render(LoginPage);
		const google = await screen.findByTestId('oauth-google');

		await userEvent.setup().click(google);

		expect(await screen.findByRole('alert')).toHaveTextContent('OAuth-Start fehlgeschlagen');
		expect(google).toBeEnabled();
	});

	it('navigates to the provider authorization URL after a successful OAuth start', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue(options({ google: true }));
		vi.mocked(startOAuth).mockResolvedValue('#google-authorization');
		render(LoginPage);
		const google = await screen.findByTestId('oauth-google');

		await userEvent.setup().click(google);

		await vi.waitFor(() => expect(window.location.hash).toBe('#google-authorization'));
	});

	it('uses a safe fallback for untyped OAuth startup errors', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue(options({ google: true }));
		vi.mocked(startOAuth).mockRejectedValue('untyped failure');
		render(LoginPage);
		const google = await screen.findByTestId('oauth-google');

		await userEvent.setup().click(google);

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'OAuth konnte nicht gestartet werden.'
		);
	});

	it('explains when OAuth registration is required', () => {
		pageState.url = new URL('http://localhost/login?oauth_error=OAUTH_REGISTRATION_REQUIRED');
		render(LoginPage);

		expect(screen.getByTestId('oauth-error')).toHaveTextContent(/noch kein LILLY-Konto/i);
		expect(screen.getByRole('link', { name: /jetzt registrieren/i })).toHaveAttribute(
			'href',
			'/register'
		);
	});

	it.each([
		['OAUTH_PROVIDER_DENIED', 'Anmeldung beim Anbieter wurde abgebrochen'],
		['OAUTH_VERIFIED_EMAIL_REQUIRED', 'keine bestätigte primäre E-Mail-Adresse'],
		['OAUTH_STATE_INVALID', 'Anmeldevorgang ist abgelaufen oder ungültig'],
		['OAUTH_PROVIDER_DISABLED', 'Anmeldeanbieter ist derzeit nicht verfügbar'],
		['OAUTH_PROVIDER_ERROR', 'Anmeldeanbieter konnte nicht erreicht werden']
	])('shows the mapped OAuth error for %s', (code, message) => {
		pageState.url = new URL(`http://localhost/login?oauth_error=${code}`);

		render(LoginPage);

		expect(screen.getByTestId('oauth-error')).toHaveTextContent(message);
	});

	it('shows tagline text', () => {
		render(LoginPage);
		expect(
			screen.getByText(/Listing Inventory for Lovely Little Yellowbacks/i)
		).toBeInTheDocument();
	});

	it('shows registration link', () => {
		render(LoginPage);
		const link = screen.getByRole('link', { name: /registrieren/i });
		expect(link).toBeInTheDocument();
		expect(link).toHaveAttribute('href', '/register');
	});

	it('links to password recovery', () => {
		render(LoginPage);
		expect(screen.getByRole('link', { name: /passwort vergessen/i })).toHaveAttribute(
			'href',
			'/forgot-password'
		);
	});

	it('shows reset confirmation from the redirect', () => {
		pageState.url = new URL('http://localhost/login?reset=true');
		render(LoginPage);
		expect(screen.getByRole('status')).toHaveTextContent(/Passwort erfolgreich geändert/i);
	});

	it.each([
		['nothing', '', ''],
		['an incomplete address', 'invalid-email', ' ']
	])(
		'does not complain about fields that were only visited with %s',
		async (_, email, password) => {
			render(LoginPage);
			const user = userEvent.setup();

			await user.click(screen.getByLabelText(/e-mail/i));
			if (email) await user.keyboard(email);
			await user.tab();
			if (password) await user.keyboard(password);
			await user.tab();

			expect(screen.getByLabelText(/e-mail/i)).not.toHaveAttribute('aria-invalid');
			expect(screen.getByLabelText(/passwort/i)).not.toHaveAttribute('aria-invalid');
			expect(screen.queryByText(/ist erforderlich|gültige E-Mail/i)).not.toBeInTheDocument();
		}
	);

	it('marks the fields once the form is sent and updates them while typing', async () => {
		const { login } = await import('#lib/api/auth.js');
		render(LoginPage);
		const user = userEvent.setup();
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		expect(screen.getByText('E-Mail-Adresse ist erforderlich')).toBeInTheDocument();
		expect(screen.getByText('Passwort ist erforderlich')).toBeInTheDocument();
		expect(screen.getByLabelText(/e-mail/i)).toHaveFocus();

		await user.keyboard('demo@lilly');
		expect(screen.getByText('Bitte eine gültige E-Mail-Adresse eingeben')).toBeInTheDocument();
		await user.keyboard('.app');
		expect(screen.getByLabelText(/e-mail/i)).not.toHaveAttribute('aria-invalid');

		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));
		expect(screen.getByLabelText(/passwort/i)).toHaveFocus();
		expect(login).not.toHaveBeenCalled();
	});

	it('calls login API on valid form submission', async () => {
		const { login } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		mockLogin.mockResolvedValue({ message: 'Login successful', two_factor_required: false });

		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'demo@lilly.app');
		await user.type(screen.getByLabelText(/passwort/i), 'demo1234');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		expect(mockLogin).toHaveBeenCalledWith({
			email: 'demo@lilly.app',
			password: 'demo1234'
		});
	});

	describe('returns to the requested page', () => {
		const target = 'http://localhost/login?return_to=%2Ftrades%2F5';

		async function signInWithPassword(result: { two_factor_required: boolean }) {
			const { login } = await import('#lib/api/auth.js');
			vi.mocked(login).mockResolvedValue({ message: 'ok', ...result });
			render(LoginPage);
			await userEvent.type(screen.getByLabelText(/e-mail/i), 'demo@lilly.app');
			await userEvent.type(screen.getByLabelText(/passwort/i), 'demo1234{Enter}');
		}

		async function expectOnly(address: string) {
			const { goto } = await import('$app/navigation');
			await vi.waitFor(() => expect(goto).toHaveBeenCalled());
			await tick();
			expect(vi.mocked(goto).mock.calls).toEqual([[address, { replace: true }]]);
		}

		it.each([
			['/trades/5', '/trades/5'],
			['/oauth/link', '/oauth/link'],
			['//evil.example', '/'],
			['/login', '/']
		])('after the password (%s)', async (returnTo, expected) => {
			pageState.url = new URL(`http://localhost/login?return_to=${encodeURIComponent(returnTo)}`);
			await signInWithPassword({ two_factor_required: false });
			await expectOnly(expected);
		});

		it('after the code of the second factor', async () => {
			pageState.url = new URL(target);
			twoFactor.finishTwoFactorLogin.mockResolvedValue({
				message: 'ok',
				two_factor_required: false
			});
			await signInWithPassword({ two_factor_required: true });
			await userEvent.type(await screen.findByTestId('two-factor-code'), '123456{Enter}');
			await expectOnly('/trades/5');
		});

		it.each(['button', 'autofill'])('after a passkey (%s)', async (way) => {
			const { fetchAuthOptions } = await import('#lib/api/auth.js');
			vi.mocked(fetchAuthOptions).mockResolvedValue(options({ passkeys: true }));
			pageState.url = new URL(target);
			if (way === 'autofill') passkeys.offer.mockResolvedValue({ message: 'ok' });
			else passkeys.signIn.mockResolvedValue({ message: 'ok' });
			render(LoginPage);
			if (way === 'button') await userEvent.click(await screen.findByTestId('passkey-login'));
			await expectOnly('/trades/5');
		});

		it.each([
			[target, '/trades/5'],
			['http://localhost/login', null]
		])('after Google, which loses the address (%s)', async (address, expected) => {
			const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
			vi.mocked(fetchAuthOptions).mockResolvedValue(options({ google: true }));
			vi.mocked(startOAuth).mockResolvedValue('#google-authorization');
			rememberOAuthReturn('/older');
			pageState.url = new URL(address);
			render(LoginPage);
			await userEvent.click(await screen.findByTestId('oauth-google'));
			await vi.waitFor(() => expect(window.location.hash).toBe('#google-authorization'));
			expect(takeOAuthReturn()).toBe(expected);
		});

		it('after another attempt when Google was cancelled', async () => {
			rememberOAuthReturn('/trades/5');
			pageState.url = new URL('http://localhost/login?oauth_error=OAUTH_REGISTRATION_REQUIRED');
			await signInWithPassword({ two_factor_required: false });
			expect(screen.getByRole('link', { name: 'Jetzt registrieren' })).toHaveAttribute(
				'href',
				'/register?return_to=%2Ftrades%2F5'
			);
			await expectOnly('/trades/5');
		});

		it('after registering first', () => {
			pageState.url = new URL(target);
			render(LoginPage);
			expect(screen.getByRole('link', { name: 'Registrieren' })).toHaveAttribute(
				'href',
				'/register?return_to=%2Ftrades%2F5'
			);
		});

		it.each([
			[target, '/trades/5'],
			['http://localhost/login', '/']
		])('at once with a session, which is checked first (%s)', async (address, expected) => {
			const { goto } = await import('$app/navigation');
			pageState.url = new URL(address);
			session.set('isLoading', true);
			session.set('isAuthenticated', true);
			render(LoginPage);
			await tick();
			expect(goto).not.toHaveBeenCalled();
			session.set('isLoading', false);
			await expectOnly(expected);
		});

		it.each(['reset', 'recovered'])('not with a session that %s has ended', async (parameter) => {
			const { goto } = await import('$app/navigation');
			pageState.url = new URL(`http://localhost/login?${parameter}=true`);
			session.set('isAuthenticated', true);
			render(LoginPage);
			await screen.findByTestId('release-notes');
			expect(screen.getByTestId('login-success')).toBeInTheDocument();
			expect(goto).not.toHaveBeenCalled();
		});

		it('not before a member has read why Google did not confirm them', async () => {
			const { goto } = await import('$app/navigation');
			pageState.url = new URL('http://localhost/login?oauth_error=OAUTH_STATE_INVALID');
			session.set('isAuthenticated', true);
			render(LoginPage);
			await screen.findByTestId('release-notes');
			expect(screen.getByTestId('oauth-error')).toBeInTheDocument();
			expect(goto).not.toHaveBeenCalled();
		});
	});

	describe('with a second factor', () => {
		async function enterPassword() {
			const { login } = await import('#lib/api/auth.js');
			vi.mocked(login).mockResolvedValue({ message: 'Code needed', two_factor_required: true });
			render(LoginPage);
			await userEvent.type(screen.getByLabelText(/e-mail/i), 'demo@lilly.app');
			await userEvent.type(screen.getByLabelText(/passwort/i), 'demo1234');
			await userEvent.click(screen.getByTestId('submit-button'));
			return screen.findByTestId('two-factor-code');
		}

		it('creates the session only after the code', async () => {
			const { goto } = await import('$app/navigation');
			const { initAuth } = await import('#lib/stores/auth.svelte.js');
			const code = await enterPassword();
			expect(code).toHaveFocus();
			expect(code).toHaveAttribute('autocomplete', 'one-time-code');
			expect(screen.queryByTestId('login-form')).not.toBeInTheDocument();
			expect(screen.queryByTestId('oauth-google')).not.toBeInTheDocument();
			expect(initAuth).not.toHaveBeenCalled();

			twoFactor.finishTwoFactorLogin
				.mockRejectedValueOnce(new TwoFactorError('Falscher Code', 'TWO_FACTOR_CODE_INVALID'))
				.mockResolvedValue({ message: 'ok', two_factor_required: false });
			await userEvent.type(code, '111111');
			await userEvent.click(screen.getByTestId('two-factor-login-submit'));
			expect(await screen.findByTestId('two-factor-login-error')).toHaveTextContent(
				'Falscher Code'
			);
			expect(code).toHaveValue('');
			expect(code).toHaveFocus();
			await userEvent.type(code, '123456{Enter}');
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/', { replace: true }));
			expect(twoFactor.finishTwoFactorLogin).toHaveBeenLastCalledWith('123456');
			expect(initAuth).toHaveBeenCalledWith(true);
		});

		it('returns to the password when the server ended the attempt or the user asks', async () => {
			const code = await enterPassword();
			twoFactor.finishTwoFactorLogin.mockRejectedValue(
				new TwoFactorError('Bitte erneut anmelden.', 'TWO_FACTOR_CHALLENGE_INVALID')
			);
			await userEvent.type(code, '123456{Enter}');
			expect(await screen.findByTestId('login-error')).toHaveTextContent('Bitte erneut anmelden.');
			expect(screen.getByLabelText(/e-mail/i)).toHaveValue('demo@lilly.app');
			expect(screen.getByLabelText(/passwort/i)).toHaveValue('');
			expect(screen.getByLabelText(/passwort/i)).toHaveFocus();

			await userEvent.type(screen.getByLabelText(/passwort/i), 'demo1234');
			await userEvent.click(screen.getByTestId('submit-button'));
			await userEvent.click(await screen.findByTestId('two-factor-login-restart'));
			expect(screen.getByTestId('login-form')).toBeInTheDocument();
			expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();
		});
	});

	it('purges local account data and opens recovery for a pending deletion', async () => {
		const { login } = await import('#lib/api/auth.js');
		const { goto } = await import('$app/navigation');
		const { deactivateAccountLocally } = await import('#lib/stores/auth.svelte.js');
		vi.mocked(login).mockResolvedValue({
			message: 'Account deletion is pending',
			two_factor_required: false,
			account_state: 'pending_deletion',
			scheduled_for: '2026-08-24T08:00:00Z'
		});
		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'demo@lilly.app');
		await user.type(screen.getByLabelText(/passwort/i), 'demo1234');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		await vi.waitFor(() => expect(deactivateAccountLocally).toHaveBeenCalledOnce());
		expect(goto).toHaveBeenCalledWith('/account/deletion');
	});

	it('shows error message on failed login', async () => {
		const { login } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		mockLogin.mockRejectedValue(new Error('Invalid email or password'));

		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'wrong@email.com');
		await user.type(screen.getByLabelText(/passwort/i), 'wrongpassword');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		const errorAlert = await screen.findByRole('alert');
		expect(errorAlert).toHaveTextContent(/Invalid email or password/i);
	});

	it('shows resend verification button when email is not verified', async () => {
		const { login } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		const error = new Error('Email not verified') as Error & { code?: string };
		error.code = 'EMAIL_NOT_VERIFIED';
		mockLogin.mockRejectedValue(error);

		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'unverified@test.com');
		await user.type(screen.getByLabelText(/passwort/i), 'password123');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		const resendButton = await screen.findByTestId('resend-verification-button');
		expect(resendButton).toBeInTheDocument();
	});

	it('sends resend verification email on button click', async () => {
		const { login, resendVerification } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		const mockResend = vi.mocked(resendVerification);

		const error = new Error('Email not verified') as Error & { code?: string };
		error.code = 'EMAIL_NOT_VERIFIED';
		mockLogin.mockRejectedValue(error);
		mockResend.mockResolvedValue(undefined);

		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'unverified@test.com');
		await user.type(screen.getByLabelText(/passwort/i), 'password123');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		const resendButton = await screen.findByTestId('resend-verification-button');
		await user.click(resendButton);

		expect(mockResend).toHaveBeenCalledWith('unverified@test.com');
		expect(await screen.findByText(/Bestätigungsmail wurde erneut gesendet/i)).toBeInTheDocument();
	});

	it('keeps the resend response indistinguishable when delivery fails', async () => {
		const { login, resendVerification } = await import('#lib/api/auth.js');
		const error = new Error('Email not verified') as Error & { code?: string };
		error.code = 'EMAIL_NOT_VERIFIED';
		vi.mocked(login).mockRejectedValue(error);
		vi.mocked(resendVerification).mockRejectedValue(new Error('Delivery failed'));
		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'unverified@test.com');
		await user.type(screen.getByLabelText(/passwort/i), 'password123');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));
		await user.click(await screen.findByTestId('resend-verification-button'));

		expect(await screen.findByText(/Bestätigungsmail wurde erneut gesendet/i)).toBeInTheDocument();
	});

	it('shows generic error message on login failure without code', async () => {
		const { login } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		mockLogin.mockRejectedValue(new Error(''));

		render(LoginPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/e-mail/i), 'test@test.com');
		await user.type(screen.getByLabelText(/passwort/i), 'password123');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		const errorAlert = await screen.findByRole('alert');
		expect(errorAlert).toHaveTextContent(/unerwarteter Fehler/i);
	});

	it('does not submit form when fields are invalid', async () => {
		const { login } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);

		render(LoginPage);
		const user = userEvent.setup();

		// Click submit without filling in fields
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		expect(mockLogin).not.toHaveBeenCalled();
	});

	it('does not call resend when email is empty', async () => {
		const { login, resendVerification } = await import('#lib/api/auth.js');
		const mockLogin = vi.mocked(login);
		const mockResend = vi.mocked(resendVerification);

		const error = new Error('Email not verified') as Error & { code?: string };
		error.code = 'EMAIL_NOT_VERIFIED';
		mockLogin.mockRejectedValue(error);

		render(LoginPage);
		const user = userEvent.setup();

		// Type email, then clear it, then submit
		const emailInput = screen.getByLabelText(/e-mail/i);
		await user.type(emailInput, 'test@test.com');
		await user.type(screen.getByLabelText(/passwort/i), 'password');
		await user.click(screen.getByRole('button', { name: /^anmelden$/i }));

		// Now clear the email field before clicking resend
		await user.clear(emailInput);

		const resendButton = await screen.findByTestId('resend-verification-button');
		await user.click(resendButton);

		// resendVerification should not be called with empty email
		expect(mockResend).not.toHaveBeenCalled();
	});

	describe('with passkeys', () => {
		async function renderWithPasskeys() {
			const { fetchAuthOptions } = await import('#lib/api/auth.js');
			vi.mocked(fetchAuthOptions).mockResolvedValue(
				options({ google: true, github: true, passkeys: true })
			);
			const view = render(LoginPage);
			await vi.waitFor(() => expect(passkeys.offer).toHaveBeenCalled());
			return view;
		}

		it('offers no autofill when the server has no passkeys', async () => {
			render(LoginPage);
			await screen.findByTestId('release-notes');
			expect(passkeys.offer).not.toHaveBeenCalled();
		});

		it('says after a password reset that passkeys stay valid', async () => {
			pageState.url = new URL('http://localhost/login?reset=true');
			await renderWithPasskeys();
			expect(screen.getByTestId('login-success')).not.toHaveTextContent(/passkey/i);
			expect(screen.getByTestId('sign-in-methods')).toHaveTextContent(
				'Deine Passkeys gelten weiter. Prüfe sie nach der Anmeldung im Profil unter „Anmeldung und Sicherheit“.'
			);
		});

		it('signs in without an email address', async () => {
			const { goto } = await import('$app/navigation');
			const { initAuth } = await import('#lib/stores/auth.svelte.js');
			passkeys.signIn.mockResolvedValue({ message: 'ok' });
			await renderWithPasskeys();
			await userEvent.click(screen.getByTestId('passkey-login'));
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/', { replace: true }));
			expect(initAuth).toHaveBeenCalledWith(true);
			expect(passkeys.offer.mock.calls[0][0].aborted).toBe(true);
		});

		it('leads accounts scheduled for deletion to the withdrawal page', async () => {
			const { goto } = await import('$app/navigation');
			const { deactivateAccountLocally, initAuth } = await import('#lib/stores/auth.svelte.js');
			passkeys.signIn.mockResolvedValue({ message: 'ok', account_state: 'pending_deletion' });
			await renderWithPasskeys();
			await userEvent.click(screen.getByTestId('passkey-login'));
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/account/deletion'));
			expect(deactivateAccountLocally).toHaveBeenCalled();
			expect(initAuth).not.toHaveBeenCalled();
		});

		it('treats a closed dialog as a normal outcome and offers autofill again', async () => {
			passkeys.signIn.mockRejectedValue(new PasskeyCancelled());
			await renderWithPasskeys();
			await userEvent.click(screen.getByTestId('passkey-login'));
			expect(await screen.findByTestId('passkey-notice')).toHaveTextContent(/abgebrochen/);
			expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();
			expect(passkeys.offer).toHaveBeenCalledTimes(2);
			expect(screen.getByTestId('passkey-login')).toBeEnabled();
		});

		it('explains a passkey that is not known', async () => {
			passkeys.signIn.mockRejectedValue(new PasskeyError('Unbekannter Passkey.', undefined, 401));
			await renderWithPasskeys();
			await userEvent.click(screen.getByTestId('passkey-login'));
			expect(await screen.findByTestId('login-error')).toHaveTextContent('Unbekannter Passkey.');
		});

		it('asks for the address before it sends the verification mail again', async () => {
			const { resendVerification } = await import('#lib/api/auth.js');
			passkeys.signIn.mockRejectedValue(new PasskeyError('mail', 'EMAIL_NOT_VERIFIED', 403));
			await renderWithPasskeys();
			await userEvent.click(screen.getByTestId('passkey-login'));
			await userEvent.click(await screen.findByTestId('resend-verification-button'));
			expect(resendVerification).not.toHaveBeenCalled();
			expect(screen.getByTestId('email-input')).toHaveFocus();
			expect(screen.getByText('E-Mail-Adresse ist erforderlich')).toBeInTheDocument();
			await userEvent.type(screen.getByTestId('email-input'), 'sammler@example.test');
			await userEvent.click(screen.getByTestId('resend-verification-button'));
			expect(resendVerification).toHaveBeenCalledWith('sammler@example.test');
		});

		it('signs in with a passkey from the autofill list', async () => {
			const { goto } = await import('$app/navigation');
			passkeys.offer.mockResolvedValue({ message: 'ok' });
			await renderWithPasskeys();
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/', { replace: true }));
			expect(screen.getByTestId('email-input')).toHaveAttribute(
				'autocomplete',
				'username webauthn'
			);
		});

		it('shows why a passkey from the autofill list was rejected', async () => {
			passkeys.offer.mockRejectedValue(new PasskeyError('Wurde entfernt.', undefined, 401));
			await renderWithPasskeys();
			expect(await screen.findByTestId('login-error')).toHaveTextContent('Wurde entfernt.');
		});

		it('ends the autofill offer when the page is left', async () => {
			let reject: (cause: Error) => void = () => undefined;
			passkeys.offer.mockReturnValue(new Promise((_, fail) => (reject = fail)));
			const { unmount } = await renderWithPasskeys();
			unmount();
			expect(passkeys.offer.mock.calls[0][0].aborted).toBe(true);
			reject(new Error('late'));
			await Promise.resolve();
			expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();
		});

		it('explains missing browser support', async () => {
			passkeys.supported.mockReturnValue(false);
			await renderWithPasskeys();
			expect(screen.getByTestId('passkey-login')).toBeDisabled();
			expect(screen.getByTestId('passkey-unsupported')).toHaveTextContent(/anders an/);
		});

		it('confirms a finished recovery', () => {
			pageState.url = new URL('http://localhost/login?recovered=true');
			render(LoginPage);
			expect(screen.getByTestId('login-success')).toHaveTextContent(/wiederhergestellt/);
		});
	});
});
