import { tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import RegisterPage from '../src/routes/register/+page.svelte';
import { PasskeyCancelled, PasskeyError } from '#lib/passkeys/errors.js';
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
	url: new URL('http://localhost/register')
}));

// Mock the API module
vi.mock('#lib/api/auth.js', () => ({
	register: vi.fn(),
	fetchAuthOptions: vi.fn(),
	startOAuth: vi.fn()
}));

// Mock SvelteKit modules
vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/state', () => ({ page: pageState }));

vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => authState }));

const passkeys = vi.hoisted(() => ({ supported: vi.fn(), register: vi.fn() }));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: passkeys.supported }));
vi.mock('#lib/passkeys/ceremonies.js', () => ({ registerWithPasskey: passkeys.register }));

/** Whether the elements appear on the page in this order. */
function expectOrder(...elements: HTMLElement[]) {
	for (const [index, element] of elements.slice(1).entries())
		expect(
			elements[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
}

describe('Register Page', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		passkeys.supported.mockReturnValue(true);
		pageState.url = new URL('http://localhost/register');
		window.history.replaceState({}, '', '/register');
		sessionStorage.clear();
		session.set('isLoading', false);
		session.set('isAuthenticated', false);
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v1', url: '/privacy' },
			oauth: { google: true, github: true },
			passkeys: false
		});
	});

	it('renders the registration form with all elements', () => {
		render(RegisterPage);

		expect(screen.getByRole('heading', { name: /LILLY/i })).toBeInTheDocument();
		expect(screen.getByLabelText(/anzeigename/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/e-mail/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/^passwort$/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/passwort bestätigen/i)).toBeInTheDocument();
		expect(screen.getByLabelText(/datenschutzerklärung/i)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /^registrieren$/i })).toBeInTheDocument();
	});

	it('keeps the form and its link above the sign-in methods', async () => {
		render(RegisterPage);
		expect(screen.queryByTestId('sign-in-methods')).not.toBeInTheDocument();
		expectOrder(
			screen.getByTestId('register-form'),
			screen.getByRole('link', { name: 'Anmelden' }),
			await screen.findByTestId('sign-in-methods')
		);
	});

	it('mentions neither passkeys nor providers without them', async () => {
		const { fetchAuthOptions } = await import('#lib/api/auth.js');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v1', url: '/privacy' },
			oauth: { google: false, github: false },
			passkeys: false
		});
		const { container } = render(RegisterPage);
		await screen.findByText('Version test-v1');
		expect(container).not.toHaveTextContent(/passkey|google|github|weiter mit/i);
	});

	it('requires consent and sends its version when starting OAuth registration', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockReturnValue(new Promise(() => {}));
		render(RegisterPage);
		const google = await screen.findByTestId('oauth-google');
		// Fields that the provider fills in stay unmarked, even after an attempt with a password.
		await userEvent.click(screen.getByTestId('submit-button'));
		await userEvent.click(google);
		expect(screen.getByText('Bitte stimme der Datenschutzerklärung zu.')).toBeInTheDocument();
		expect(screen.getByLabelText(/datenschutzerklärung/i)).toHaveFocus();
		expect(screen.queryByText(/ist erforderlich/)).not.toBeInTheDocument();
		expect(startOAuth).not.toHaveBeenCalled();

		await userEvent.click(screen.getByLabelText(/datenschutzerklärung/i));
		await userEvent.click(google);

		expect(startOAuth).toHaveBeenCalledWith('google', 'register', {
			privacy_consent: true,
			privacy_policy_version: 'test-v1'
		});
		expect(screen.getByText('Weiterleitung …')).toBeInTheDocument();
	});

	it('starts a configured GitHub registration', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockReturnValue(new Promise(() => {}));
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		const user = userEvent.setup();
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));

		await user.click(screen.getByTestId('oauth-github'));

		expect(startOAuth).toHaveBeenCalledWith('github', 'register', {
			privacy_consent: true,
			privacy_policy_version: 'test-v1'
		});
		expect(screen.getByText('Weiterleitung …')).toBeInTheDocument();
	});

	it('reloads policy options when OAuth reports a version conflict', async () => {
		const { fetchAuthOptions, startOAuth } = await import('#lib/api/auth.js');
		const staleError = new Error('Policy changed') as Error & { code?: string };
		staleError.code = 'PRIVACY_POLICY_CHANGED';
		vi.mocked(startOAuth).mockRejectedValue(staleError);
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v2', url: '/privacy' },
			oauth: { google: true, github: true },
			passkeys: false
		});
		const user = userEvent.setup();
		const consent = screen.getByLabelText(/datenschutzerklärung/i);
		await user.click(consent);

		await user.click(screen.getByTestId('oauth-google'));

		await vi.waitFor(() => expect(consent).not.toBeChecked());
		expect(screen.getByText('Version test-v2')).toBeInTheDocument();
		expect(screen.getByRole('alert')).toHaveTextContent('Policy changed');
		// The button is far below the message, so the focus brings the consent into view.
		await vi.waitFor(() => expect(consent).toHaveFocus());
	});

	it('navigates to the provider authorization URL after a successful OAuth start', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockResolvedValue('#github-authorization');
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		const user = userEvent.setup();
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));

		await user.click(screen.getByTestId('oauth-github'));

		await vi.waitFor(() => expect(window.location.hash).toBe('#github-authorization'));
	});

	it('uses a safe fallback for untyped OAuth startup errors', async () => {
		const { startOAuth } = await import('#lib/api/auth.js');
		vi.mocked(startOAuth).mockRejectedValue('untyped failure');
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		const user = userEvent.setup();
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));

		await user.click(screen.getByTestId('oauth-google'));

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'OAuth konnte nicht gestartet werden.'
		);
		expect(screen.getByTestId('oauth-google')).toBeEnabled();
	});

	it.each([
		['PRIVACY_CONSENT_REQUIRED', 'ausdrückliche Datenschutz-Einwilligung'],
		['OAUTH_PROVIDER_DENIED', 'Registrierung beim Anbieter wurde abgebrochen'],
		['OAUTH_VERIFIED_EMAIL_REQUIRED', 'keine bestätigte primäre E-Mail-Adresse'],
		['OAUTH_STATE_INVALID', 'Registrierungsvorgang ist abgelaufen oder ungültig'],
		['OAUTH_PROVIDER_DISABLED', 'Registrierungsanbieter ist derzeit nicht verfügbar'],
		['OAUTH_PROVIDER_ERROR', 'Registrierungsanbieter konnte nicht erreicht werden']
	])('shows the mapped OAuth registration error for %s', (code, message) => {
		pageState.url = new URL(`http://localhost/register?oauth_error=${code}`);

		render(RegisterPage);

		expect(screen.getByRole('alert')).toHaveTextContent(message);
	});

	it('shows a callback privacy-version error', () => {
		pageState.url = new URL('http://localhost/register?oauth_error=PRIVACY_POLICY_CHANGED');
		render(RegisterPage);

		expect(screen.getByRole('alert')).toHaveTextContent(/Datenschutzerklärung wurde geändert/i);
	});

	it('shows link to login page', () => {
		render(RegisterPage);
		const link = screen.getByRole('link', { name: /anmelden/i });
		expect(link).toBeInTheDocument();
		expect(link).toHaveAttribute('href', '/login');
	});

	it('shows link to privacy policy', () => {
		render(RegisterPage);
		const link = screen.getByRole('link', { name: /datenschutzerklärung/i });
		expect(link).toHaveAttribute('href', '/privacy');
	});

	it.each([
		['nothing', ['', '', '', '']],
		['invalid values', [' ', 'invalid-email', 'short', 'different']]
	])('does not complain about fields that were only visited with %s', async (_, values) => {
		render(RegisterPage);
		const user = userEvent.setup();
		const fields = [/anzeigename/i, /e-mail/i, /^passwort$/i, /passwort bestätigen/i].map((label) =>
			screen.getByLabelText(label)
		);

		for (const [index, field] of fields.entries()) {
			await user.click(field);
			if (values[index]) await user.keyboard(values[index]);
			await user.tab();
		}

		for (const field of fields) expect(field).not.toHaveAttribute('aria-invalid');
		expect(
			screen.queryByText(/ist erforderlich|gültige E-Mail|mindestens 8|stimmen nicht überein/i)
		).not.toBeInTheDocument();
	});

	it('marks every field once the form is sent and updates them while typing', async () => {
		const { register } = await import('#lib/api/auth.js');
		render(RegisterPage);
		const user = userEvent.setup();
		await user.click(screen.getByTestId('submit-button'));

		for (const message of [
			'Anzeigename ist erforderlich',
			'E-Mail-Adresse ist erforderlich',
			'Passwort ist erforderlich',
			'Passwortbestätigung ist erforderlich',
			'Bitte stimme der Datenschutzerklärung zu.'
		])
			expect(screen.getByText(message)).toBeInTheDocument();
		expect(screen.getByLabelText(/anzeigename/i)).toHaveFocus();

		await user.keyboard('Max');
		expect(screen.queryByText('Anzeigename ist erforderlich')).not.toBeInTheDocument();
		await user.type(screen.getByLabelText(/e-mail/i), 'invalid-email');
		expect(screen.getByText('Bitte eine gültige E-Mail-Adresse eingeben')).toBeInTheDocument();
		await user.type(screen.getByLabelText(/^passwort$/i), 'short');
		expect(screen.getByText('Passwort muss mindestens 8 Zeichen lang sein')).toBeInTheDocument();
		await user.type(screen.getByLabelText(/^passwort$/i), 'aaaaaaaa');
		expect(screen.getByText('Passwort ist zu schwach')).toBeInTheDocument();
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'different');
		expect(screen.getByText('Passwörter stimmen nicht überein')).toBeInTheDocument();

		await user.click(screen.getByTestId('submit-button'));
		expect(screen.getByLabelText(/e-mail/i)).toHaveFocus();
		expect(register).not.toHaveBeenCalled();
	});

	async function fillAllFields() {
		await userEvent.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await userEvent.type(screen.getByLabelText(/e-mail/i), 'max@example.com');
		for (const label of [/^passwort$/i, /passwort bestätigen/i])
			await userEvent.type(screen.getByLabelText(label), 'Kj$9mP!xL2@q');
	}

	it('asks for the consent instead of doing nothing', async () => {
		const { register } = await import('#lib/api/auth.js');
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		await fillAllFields();
		const consent = screen.getByTestId('privacy-consent-checkbox');

		await userEvent.click(screen.getByTestId('submit-button'));
		expect(screen.getByText('Bitte stimme der Datenschutzerklärung zu.')).toBeInTheDocument();
		expect(consent).toHaveFocus();
		expect(register).not.toHaveBeenCalled();

		await userEvent.click(consent);
		expect(consent).not.toHaveAttribute('aria-invalid');
		expect(consent).toHaveAccessibleDescription('Version test-v1');
	});

	it('loads missing registration options again when the form is sent', async () => {
		const { fetchAuthOptions, register } = await import('#lib/api/auth.js');
		vi.mocked(register).mockResolvedValue({ message: 'ok' });
		vi.mocked(fetchAuthOptions).mockRejectedValueOnce(new Error('Optionen nicht verfügbar'));
		render(RegisterPage);
		await fillAllFields();
		await userEvent.click(screen.getByTestId('privacy-consent-checkbox'));
		// A message at the top would move the form while somebody fills it in.
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();

		vi.mocked(fetchAuthOptions).mockRejectedValueOnce(new Error('Optionen nicht verfügbar'));
		await userEvent.click(screen.getByTestId('submit-button'));
		expect(await screen.findByTestId('register-error')).toHaveTextContent(
			'Registrierungsoptionen konnten nicht geladen werden. Bitte versuche es erneut.'
		);
		expect(register).not.toHaveBeenCalled();
		expect(screen.getByTestId('submit-button')).toBeEnabled();

		await userEvent.click(screen.getByTestId('submit-button'));
		await vi.waitFor(() =>
			expect(register).toHaveBeenCalledWith(
				expect.objectContaining({ privacy_policy_version: 'test-v1' })
			)
		);
		expect(screen.queryByTestId('register-error')).not.toBeInTheDocument();
	});

	it('shows password strength indicator when typing', async () => {
		render(RegisterPage);
		const user = userEvent.setup();

		const input = screen.getByLabelText(/^passwort$/i);
		await user.type(input, 'testpassword');

		expect(screen.getByTestId('password-strength')).toBeInTheDocument();
	});

	it('calls register API on valid form submission', async () => {
		const { register } = await import('#lib/api/auth.js');
		const mockRegister = vi.mocked(register);
		mockRegister.mockResolvedValue({ message: 'Registration successful.' });

		render(RegisterPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max Mustermann');
		await user.type(screen.getByLabelText(/e-mail/i), 'max@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		expect(mockRegister).toHaveBeenCalledWith({
			display_name: 'Max Mustermann',
			email: 'max@example.com',
			password: 'Kj$9mP!xL2@q', // ggignore
			password_confirmation: 'Kj$9mP!xL2@q', // ggignore
			privacy_consent: true,
			privacy_policy_version: 'test-v1'
		});
	});

	it('shows error message on failed registration', async () => {
		const { register } = await import('#lib/api/auth.js');
		const mockRegister = vi.mocked(register);
		mockRegister.mockRejectedValue(
			new Error('Password is too weak. Please choose a stronger password.')
		);

		render(RegisterPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await user.type(screen.getByLabelText(/e-mail/i), 'existing@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		const errorAlert = await screen.findByRole('alert');
		expect(errorAlert).toHaveTextContent(/too weak/i);
	});

	it('renders field-specific errors returned by the backend', async () => {
		const { register } = await import('#lib/api/auth.js');
		const validationError = new Error('Validation failed') as Error & {
			fields?: Record<string, string>;
		};
		validationError.fields = {
			email: 'Diese E-Mail-Adresse ist ungültig',
			privacy_consent: 'Die Datenschutz-Einwilligung ist erforderlich'
		};
		vi.mocked(register).mockRejectedValue(validationError);
		render(RegisterPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await user.type(screen.getByLabelText(/e-mail/i), 'max@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		expect(await screen.findByText('Diese E-Mail-Adresse ist ungültig')).toBeInTheDocument();
		const consentError = screen.getByText('Die Datenschutz-Einwilligung ist erforderlich');
		expect(consentError).toHaveAttribute('id', 'privacy-consent-error');
		expect(screen.getByLabelText(/datenschutzerklärung/i)).toHaveAttribute('aria-invalid', 'true');
		expect(screen.getByLabelText(/datenschutzerklärung/i)).toHaveAccessibleDescription(
			'Version test-v1 Die Datenschutz-Einwilligung ist erforderlich'
		);
		expect(screen.getByLabelText(/e-mail/i)).toHaveFocus();
		expect(screen.getByRole('alert')).toHaveTextContent(/markierten Felder/i);
	});

	it('uses a safe fallback for an untyped registration failure', async () => {
		const { register } = await import('#lib/api/auth.js');
		vi.mocked(register).mockRejectedValue('untyped failure');
		render(RegisterPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await user.type(screen.getByLabelText(/e-mail/i), 'max@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Ein unerwarteter Fehler ist aufgetreten'
		);
	});

	it('resets consent and reloads policy options after a version conflict', async () => {
		const { register, fetchAuthOptions } = await import('#lib/api/auth.js');
		const staleError = new Error('Policy changed') as Error & { code?: string };
		staleError.code = 'PRIVACY_POLICY_CHANGED';
		vi.mocked(register).mockRejectedValue(staleError);
		render(RegisterPage);
		await screen.findByText('Version test-v1');
		vi.mocked(fetchAuthOptions).mockResolvedValue({
			privacy_policy: { version: 'test-v2', url: '/privacy' },
			oauth: { google: true, github: true },
			passkeys: false
		});
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await user.type(screen.getByLabelText(/e-mail/i), 'max@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		const consent = screen.getByLabelText(/datenschutzerklärung/i);
		await user.click(consent);
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		await vi.waitFor(() => expect(consent).not.toBeChecked());
		expect(screen.getByText('Version test-v2')).toBeInTheDocument();
	});

	it('redirects to login on successful registration', async () => {
		const { register } = await import('#lib/api/auth.js');
		const { goto } = await import('$app/navigation');
		const mockRegister = vi.mocked(register);
		const mockGoto = vi.mocked(goto);
		mockRegister.mockResolvedValue({ message: 'Registration successful.' });

		render(RegisterPage);
		const user = userEvent.setup();

		await user.type(screen.getByLabelText(/anzeigename/i), 'Max');
		await user.type(screen.getByLabelText(/e-mail/i), 'new@example.com');
		await user.type(screen.getByLabelText(/^passwort$/i), 'Kj$9mP!xL2@q');
		await user.type(screen.getByLabelText(/passwort bestätigen/i), 'Kj$9mP!xL2@q');
		await user.click(screen.getByLabelText(/datenschutzerklärung/i));
		await user.click(screen.getByRole('button', { name: /^registrieren$/i }));

		// Wait for the async operation to complete
		await vi.waitFor(() => {
			expect(mockGoto).toHaveBeenCalledWith('/login?registered=true');
		});
	});

	describe('keeps the requested page', () => {
		const target = 'http://localhost/register?return_to=%2Ftrades%2F5';

		it('on the way back to the sign-in', async () => {
			const { goto } = await import('$app/navigation');
			const { register } = await import('#lib/api/auth.js');
			vi.mocked(register).mockResolvedValue({ message: 'ok' });
			pageState.url = new URL(target);
			render(RegisterPage);
			expect(screen.getByRole('link', { name: 'Anmelden' })).toHaveAttribute(
				'href',
				'/login?return_to=%2Ftrades%2F5'
			);
			await fillAllFields();
			await userEvent.click(screen.getByTestId('privacy-consent-checkbox'));
			await userEvent.click(screen.getByTestId('submit-button'));
			await vi.waitFor(() =>
				expect(goto).toHaveBeenCalledWith('/login?registered=true&return_to=%2Ftrades%2F5')
			);
		});

		it.each([
			['http://localhost/register?oauth_error=OAUTH_PROVIDER_DENIED', '/trades/5'],
			[target, '/older'],
			['http://localhost/register', '/older']
		])('while Google registers the account (%s)', async (address, remembered) => {
			const { startOAuth } = await import('#lib/api/auth.js');
			vi.mocked(startOAuth).mockResolvedValue('#google-authorization');
			rememberOAuthReturn(remembered);
			pageState.url = new URL(address);
			render(RegisterPage);
			await userEvent.click(screen.getByTestId('privacy-consent-checkbox'));
			await userEvent.click(await screen.findByTestId('oauth-google'));
			await vi.waitFor(() => expect(window.location.hash).toBe('#google-authorization'));
			expect(takeOAuthReturn()).toBe(address.includes('?') ? '/trades/5' : null);
		});

		it.each([
			[target, '/trades/5'],
			['http://localhost/register', '/']
		])('for members with a session (%s)', async (address, expected) => {
			const { goto } = await import('$app/navigation');
			pageState.url = new URL(address);
			session.set('isLoading', true);
			session.set('isAuthenticated', true);
			render(RegisterPage);
			await tick();
			expect(goto).not.toHaveBeenCalled();
			session.set('isLoading', false);
			await vi.waitFor(() =>
				expect(vi.mocked(goto).mock.calls).toEqual([[expected, { replace: true }]])
			);
		});
	});

	describe('with a passkey', () => {
		const options = (version: string) => ({
			privacy_policy: { version, url: '/privacy' },
			oauth: { google: true, github: true },
			passkeys: true
		});

		async function renderWithPasskeys(consent = true) {
			const { fetchAuthOptions } = await import('#lib/api/auth.js');
			vi.mocked(fetchAuthOptions).mockResolvedValue(options('test-v1'));
			render(RegisterPage);
			await screen.findByText('Version test-v1');
			await userEvent.type(screen.getByLabelText(/anzeigename/i), ' Max ');
			await userEvent.type(screen.getByLabelText(/e-mail/i), 'max@example.test');
			if (consent) await userEvent.click(screen.getByLabelText(/datenschutzerklärung/i));
		}
		const submit = () => userEvent.click(screen.getByTestId('passkey-register'));

		it('creates an account without any password', async () => {
			const { goto } = await import('$app/navigation');
			await renderWithPasskeys();
			await submit();
			await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/login?registered=true'));
			expect(passkeys.register).toHaveBeenCalledWith({
				display_name: 'Max',
				email: 'max@example.test',
				privacy_consent: true,
				privacy_policy_version: 'test-v1'
			});
			expect(screen.queryByText('Passwort ist erforderlich')).not.toBeInTheDocument();
		});

		it('needs a name, an address and the consent', async () => {
			await renderWithPasskeys(false);
			await submit();
			expect(screen.getByText('Bitte stimme der Datenschutzerklärung zu.')).toBeInTheDocument();
			expect(screen.getByLabelText(/datenschutzerklärung/i)).toHaveFocus();
			expect(screen.getByLabelText(/datenschutzerklärung/i)).toHaveAccessibleDescription(
				/stimme der Datenschutzerklärung zu/
			);
			await userEvent.click(screen.getByLabelText(/datenschutzerklärung/i));
			await userEvent.clear(screen.getByLabelText(/e-mail/i));
			await submit();
			expect(screen.getByText('E-Mail-Adresse ist erforderlich')).toBeInTheDocument();
			expect(screen.getByTestId('register-error')).toHaveTextContent(/markierten Felder/);
			expect(passkeys.register).not.toHaveBeenCalled();
		});

		it('says that a closed dialog created no account', async () => {
			passkeys.register.mockRejectedValue(new PasskeyCancelled());
			await renderWithPasskeys();
			await submit();
			expect(await screen.findByTestId('passkey-notice')).toHaveTextContent(/kein Konto angelegt/);
			expect(screen.queryByTestId('register-error')).not.toBeInTheDocument();
			expect(screen.getByTestId('passkey-register')).toBeEnabled();
		});

		it('asks again for consent when the policy has changed', async () => {
			const { fetchAuthOptions } = await import('#lib/api/auth.js');
			passkeys.register.mockRejectedValue(
				new PasskeyError('Erklärung geändert.', 'PRIVACY_POLICY_CHANGED', 409)
			);
			await renderWithPasskeys();
			vi.mocked(fetchAuthOptions).mockResolvedValue(options('test-v2'));
			await submit();
			expect(await screen.findByText('Version test-v2')).toBeInTheDocument();
			expect(screen.getByLabelText(/datenschutzerklärung/i)).not.toBeChecked();
			expect(screen.getByTestId('register-error')).toHaveTextContent('Erklärung geändert.');
		});

		it('marks the fields the server rejects', async () => {
			passkeys.register.mockRejectedValue(
				new PasskeyError('Bitte überprüfe die markierten Felder.', undefined, 400, {
					email: 'Adresse ungültig'
				})
			);
			await renderWithPasskeys();
			await submit();
			expect(await screen.findByText('Adresse ungültig')).toBeInTheDocument();
			expect(screen.getByLabelText(/e-mail/i)).toHaveFocus();
		});

		it('explains missing browser support', async () => {
			passkeys.supported.mockReturnValue(false);
			await renderWithPasskeys();
			expect(screen.getByTestId('passkey-register')).toBeDisabled();
			expect(screen.getByTestId('passkey-unsupported')).toHaveTextContent(
				/registriere dich anders/
			);
		});
	});
});
