import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import type { ComponentProps } from 'svelte';
import SignInMethods from '#lib/components/auth/SignInMethods.svelte';

const passkeys = vi.hoisted(() => ({ supported: vi.fn() }));
vi.mock('#lib/passkeys/browser.js', () => ({ passkeysSupported: passkeys.supported }));

const METHODS = ['passkey-login', 'oauth-google', 'oauth-github'];
const configured = (methods: { google?: boolean; github?: boolean; passkeys?: boolean }) => ({
	privacy_policy: { version: 'test-v1', url: '/privacy' },
	oauth: { google: methods.google ?? false, github: methods.github ?? false },
	passkeys: methods.passkeys ?? false
});
const everything = configured({ google: true, github: true, passkeys: true });

function show(props: Partial<ComponentProps<typeof SignInMethods>>) {
	const handlers = { onpasskey: vi.fn(), onoauth: vi.fn() };
	render(SignInMethods, {
		props: {
			options: everything,
			action: 'login',
			disabled: false,
			busy: null,
			...handlers,
			...props
		}
	});
	return handlers;
}

describe('sign-in methods', () => {
	beforeEach(() => passkeys.supported.mockReturnValue(true));

	it.each([
		['the options are unknown', null],
		['no method is configured', configured({})]
	])('shows nothing while %s', (_, options) => {
		show({ options });
		expect(screen.queryByTestId('sign-in-methods')).not.toBeInTheDocument();
		expect(screen.queryByText('oder weiter mit')).not.toBeInTheDocument();
	});

	it.each([
		[configured({ google: true }), ['oauth-google']],
		[configured({ github: true }), ['oauth-github']],
		[configured({ passkeys: true }), ['passkey-login']],
		[everything, METHODS]
	])('shows only what is configured (%#)', (options, expected) => {
		show({ options });
		expect(screen.getByText('oder weiter mit')).toBeInTheDocument();
		expect(METHODS.filter((method) => screen.queryByTestId(method))).toEqual(expected);
	});

	it('reports the chosen method', async () => {
		const { onpasskey, onoauth } = show({});
		await userEvent.click(screen.getByTestId('passkey-login'));
		expect(onpasskey).toHaveBeenCalledOnce();
		await userEvent.click(screen.getByTestId('oauth-google'));
		await userEvent.click(screen.getByTestId('oauth-github'));
		expect(onoauth.mock.calls).toEqual([['google'], ['github']]);
	});

	it.each([
		['passkey' as const, 'passkey-login', 'Warte auf Passkey …'],
		['google' as const, 'oauth-google', 'Weiterleitung …'],
		['github' as const, 'oauth-github', 'Weiterleitung …']
	])('blocks every method while %s is running', (busy, running, label) => {
		show({ busy });
		for (const method of METHODS) expect(screen.getByTestId(method)).toBeDisabled();
		expect(screen.getByTestId(running)).toHaveTextContent(label);
		expect(screen.getAllByText(label)).toHaveLength(1);
	});

	it('blocks every method while the page is not ready', () => {
		show({ disabled: true });
		for (const method of METHODS) expect(screen.getByTestId(method)).toBeDisabled();
	});

	it('leads to a new link after losing a passkey', () => {
		show({ passkeyNote: 'Deine Passkeys gelten weiter.' });
		expect(screen.getByRole('link', { name: 'Passkey verloren?' })).toHaveAttribute(
			'href',
			'/forgot-password'
		);
		expect(
			screen
				.getByText('Deine Passkeys gelten weiter.')
				.compareDocumentPosition(screen.getByTestId('passkey-login')) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});

	it('names the registration and offers no recovery there', () => {
		show({ action: 'register' });
		expect(screen.getByRole('button', { name: 'Mit Passkey registrieren' })).toBeEnabled();
		expect(screen.getByTestId('passkey-hint')).toHaveTextContent(/kein Passwort/);
		expect(screen.queryByTestId('passkey-lost-link')).not.toBeInTheDocument();
	});

	it.each([
		['login' as const, /melde dich anders an/],
		['register' as const, /registriere dich anders/]
	])('explains missing browser support (%s)', (action, explanation) => {
		passkeys.supported.mockReturnValue(false);
		show({ action });
		expect(screen.getByTestId(`passkey-${action}`)).toBeDisabled();
		expect(screen.getByTestId('passkey-unsupported')).toHaveTextContent(explanation);
		expect(screen.getByTestId('oauth-google')).toBeEnabled();
	});
});
