import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import { assertApiResponse } from './api-contract';
import { test as base, expect } from './fixtures';
import { linkFromMail, mailpitContext, verifyAddress, waitForMail } from './mailpit';
import { VirtualAuthenticator } from './virtual-authenticator';

const RECOVERY_SUBJECT = 'Stelle den Zugang zu deinem LILLY-Konto wieder her';

const test = base.extend<{ mailpit: APIRequestContext }>({
	mailpit: async ({ playwright }, use) => {
		const context = await mailpitContext(playwright);
		await use(context);
		await context.dispose();
	}
});
// Every test signs in with its own account.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

async function fillPerson(page: Page, name: string, email: string) {
	await page.goto('/register');
	await page.getByLabel('Anzeigename').fill(name);
	await page.getByLabel('E-Mail').fill(email);
	await page.getByTestId('privacy-consent-checkbox').check();
	await expect(page.getByTestId('passkey-register')).toBeEnabled();
}

/** Create a verified account whose only sign-in method is a passkey. */
async function registerWithPasskey(
	page: Page,
	request: APIRequestContext,
	mailpit: APIRequestContext,
	name: string
): Promise<string> {
	const email = `passkey-${randomUUID()}@example.test`;
	await fillPerson(page, name, email);
	await page.getByTestId('passkey-register').click();
	await expect(page).toHaveURL(/\/login\?registered=true$/);
	await verifyAddress(mailpit, request, email);
	return email;
}

/**
 * The login page also offers passkeys as autofill suggestions. A simulated authenticator accepts
 * them at once, before a test could click the button.
 */
async function withoutAutofill(page: Page) {
	await page.addInitScript(() => {
		window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
	});
}

/** Open an address that leads to the sign-in and back again. */
async function signInWithPasskey(page: Page, address = '/') {
	await page.goto(address === '/' ? '/login' : address);
	await page.getByTestId('passkey-login').click();
	await expect(page).toHaveURL(address);
}

async function openSecurityPage(page: Page) {
	await page.goto('/profile');
	await page.getByTestId('account-security-link').click();
	await expect(page.getByTestId('passkey-new-name')).toBeVisible();
}

async function requestRecoveryLink(
	page: Page,
	mailpit: APIRequestContext,
	email: string
): Promise<string> {
	await page.goto('/login');
	await page.getByTestId('forgot-password-link').click();
	await expect(page).toHaveURL('/forgot-password');
	await page.getByLabel('E-Mail').fill(email);
	await page.getByRole('button', { name: 'Link anfordern' }).click();
	await expect(page.getByTestId('reset-request-success')).toBeVisible();
	return linkFromMail(await waitForMail(mailpit, email, RECOVERY_SUBJECT), '/recover-account');
}

async function expectAccessible(page: Page) {
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations).toEqual([]);
}

test.describe('with a simulated authenticator', () => {
	test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium can simulate passkeys');

	test('registers without a password, signs in and manages passkeys', async ({
		page,
		anonymousRequest,
		mailpit
	}) => {
		await withoutAutofill(page);
		const client = await VirtualAuthenticator.connect(page);
		const laptop = await VirtualAuthenticator.add(client);
		const email = await registerWithPasskey(page, anonymousRequest, mailpit, 'Passkey Sammler');
		expect(await laptop.credentialCount()).toBe(1);

		await signInWithPasskey(page);
		const me = await page.request.get('/api/v1/auth/me');
		await assertApiResponse(me);
		expect(await me.json()).toMatchObject({ email, display_name: 'Passkey Sammler' });

		await openSecurityPage(page);
		await expect(page.getByTestId('passkey-item')).toHaveCount(1);
		await expect(page.getByTestId('passkey-remove')).toBeDisabled();
		await expect(page.getByTestId('passkey-only-method')).toBeVisible();
		await expectAccessible(page);

		// A device that already holds a passkey of this account cannot get a second one.
		await page.getByTestId('passkey-add').click();
		await expect(page.getByTestId('security-error')).toContainText('bereits einen Passkey');

		await laptop.setTouched(false);
		const securityKey = await VirtualAuthenticator.add(client, 'usb');
		await page.getByTestId('passkey-new-name').fill('Mein Schlüssel');
		await page.getByTestId('passkey-add').click();
		await expect(page.getByTestId('security-notice')).toContainText('„Mein Schlüssel“');
		await expect(page.getByTestId('passkey-item')).toHaveCount(2);
		await waitForMail(mailpit, email, 'Neuer Passkey für dein LILLY-Konto');

		await page.getByRole('button', { name: '„Mein Schlüssel“ umbenennen' }).click();
		await page.getByTestId('passkey-rename-input').fill('Ersatzschlüssel');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: '„Ersatzschlüssel“ umbenennen' })).toBeFocused();

		await page.getByRole('button', { name: /^„Passkey vom .*“ entfernen$/ }).click();
		await expect(page.getByTestId('passkey-remove-dialog')).toBeVisible();
		await expectAccessible(page);
		await page.getByTestId('passkey-remove-confirm').click();
		await expect(page.getByTestId('passkey-item')).toHaveCount(1);
		await expect(page.getByTestId('passkey-name')).toHaveText('Ersatzschlüssel');
		await waitForMail(mailpit, email, 'Passkey aus deinem LILLY-Konto entfernt');

		// The remaining passkey still works, the removed one does not.
		await page.context().clearCookies();
		await signInWithPasskey(page, '/collection/add?series=maddrax');
		await page.context().clearCookies();
		await securityKey.remove();
		await laptop.setTouched(true);
		await page.goto('/login');
		await page.getByTestId('passkey-login').click();
		await expect(page.getByTestId('login-error')).toContainText('gehört zu keinem LILLY-Konto');
	});

	test('signs in through a suggestion of the browser without a click', async ({
		page,
		anonymousRequest,
		mailpit
	}) => {
		const client = await VirtualAuthenticator.connect(page);
		await VirtualAuthenticator.add(client);
		const email = await registerWithPasskey(page, anonymousRequest, mailpit, 'Autofill');
		await page.goto('/login');
		await expect(page).toHaveURL('/');
		const me = await page.request.get('/api/v1/auth/me');
		await assertApiResponse(me);
		expect(await me.json()).toMatchObject({ email });
	});

	test('creates no account when the device does not confirm the person', async ({ page }) => {
		const client = await VirtualAuthenticator.connect(page);
		const authenticator = await VirtualAuthenticator.add(client);
		await authenticator.setUserVerified(false);
		await fillPerson(page, 'Abbrecher', `passkey-${randomUUID()}@example.test`);
		await page.getByTestId('passkey-register').click();
		await expect(page.getByTestId('passkey-notice')).toContainText('kein Konto angelegt');
		expect(await authenticator.credentialCount()).toBe(0);

		await authenticator.setUserVerified(true);
		await page.getByTestId('passkey-register').click();
		await expect(page).toHaveURL(/\/login\?registered=true$/);
	});

	test('recovers an account after its only device is lost', async ({
		page,
		anonymousRequest,
		mailpit
	}) => {
		await withoutAutofill(page);
		const client = await VirtualAuthenticator.connect(page);
		const lost = await VirtualAuthenticator.add(client);
		const email = await registerWithPasskey(page, anonymousRequest, mailpit, 'Pechvogel');
		await signInWithPasskey(page);
		const oldSession = await page.request.storageState();
		await page.context().clearCookies();
		await lost.remove();

		const replacement = await VirtualAuthenticator.add(client);
		const link = await requestRecoveryLink(page, mailpit, email);
		await page.goto(link);
		await expect(page.getByTestId('remove-existing')).toBeChecked();
		await expectAccessible(page);
		await page.getByTestId('recover-passkey').click();
		await expect(page).toHaveURL(/\/login\?recovered=true$/);
		expect(await replacement.credentialCount()).toBe(1);
		await waitForMail(mailpit, email, 'Zugang zu deinem LILLY-Konto wiederhergestellt');

		// The old session is over, the old passkey is gone and the link works only once.
		const access = oldSession.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
		const stale = await anonymousRequest.get('/api/v1/auth/me', { headers: { Cookie: access } });
		expect(stale.status()).toBe(401);
		await signInWithPasskey(page);
		await openSecurityPage(page);
		await expect(page.getByTestId('passkey-item')).toHaveCount(1);
		await page.context().clearCookies();
		await page.goto(link);
		await page.getByTestId('recover-passkey').click();
		await expect(page.getByTestId('recover-error')).toContainText('bereits verwendet');
	});

	test('adds a passkey to a password account and ends other sessions', async ({
		page,
		anonymousRequest,
		mailpit
	}) => {
		const email = `passkey-${randomUUID()}@example.test`;
		const password = `Amber-Comet-47-Library!-${randomUUID()}`;
		const options = await (await anonymousRequest.get('/api/v1/auth/options')).json();
		const registration = await anonymousRequest.post('/api/v1/auth/register', {
			data: {
				display_name: 'Bestandskonto',
				email,
				password,
				password_confirmation: password,
				privacy_consent: true,
				privacy_policy_version: options.privacy_policy.version
			}
		});
		expect(registration.status()).toBe(201);
		await verifyAddress(mailpit, anonymousRequest, email);
		const other = await anonymousRequest.post('/api/v1/auth/login', { data: { email, password } });
		expect(other.ok()).toBe(true);
		expect((await anonymousRequest.get('/api/v1/auth/me')).ok()).toBe(true);

		await page.goto('/login');
		await page.getByTestId('email-input').fill(email);
		await page.getByTestId('password-input').fill(password);
		await page.getByTestId('submit-button').click();
		await expect(page).toHaveURL('/');
		const client = await VirtualAuthenticator.connect(page);
		await VirtualAuthenticator.add(client);

		// Pretend that the last sign-in was too long ago, first with the password, then the passkey.
		let recent = false;
		await page.route('**/api/v1/me/reauthentication/options', async (route) => {
			const response = await route.fetch();
			const json = { ...(await response.json()), recent_authentication: recent };
			await route.fulfill({ response, json });
			recent = true;
		});
		await openSecurityPage(page);
		await expect(page.getByTestId('passkey-add')).toBeDisabled();
		await page.getByLabel('Aktuelles Passwort').fill(password);
		await page.getByTestId('security-confirm-password').click();
		await expect(page.getByText('Deine Anmeldung ist bestätigt.')).toBeVisible();
		await page.getByTestId('passkey-add').click();
		await expect(page.getByTestId('passkey-item')).toHaveCount(1);
		await expect(page.getByTestId('passkey-remove')).toBeEnabled();

		recent = false;
		await page.reload();
		await page.getByTestId('security-confirm-passkey').click();
		await expect(page.getByText('Deine Anmeldung ist bestätigt.')).toBeVisible();

		await page.getByTestId('revoke-sessions').click();
		await expect(page.getByTestId('security-notice')).toContainText('Dieses Gerät bleibt');
		expect((await anonymousRequest.get('/api/v1/auth/me')).status()).toBe(401);
		expect((await page.request.get('/api/v1/auth/me')).ok()).toBe(true);
	});
});

test.describe('in a browser without passkeys', () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			Reflect.deleteProperty(window, 'PublicKeyCredential');
		});
	});

	test('keeps the other ways to register and sign in', async ({ page }) => {
		await page.goto('/register');
		await expect(page.getByTestId('passkey-unsupported')).toBeVisible();
		await expect(page.getByTestId('passkey-register')).toBeDisabled();

		await page.goto('/login');
		await expect(page.getByTestId('passkey-unsupported')).toBeVisible();
		await expect(page.getByTestId('passkey-login')).toBeDisabled();
		await expectAccessible(page);
		await page.getByTestId('email-input').fill('demo@lilly.app');
		await page.getByTestId('password-input').fill('demo1234');
		await page.getByTestId('submit-button').click();
		await expect(page).toHaveURL('/');

		await page.goto('/account/security');
		await expect(page.getByTestId('passkeys-empty')).toBeVisible();
		await expect(page.getByTestId('passkey-unsupported')).toBeVisible();
	});

	test('explains an incomplete recovery link', async ({ page }) => {
		await page.goto('/recover-account?token=short');
		await expect(page.getByTestId('missing-recovery-token')).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('link', { name: 'Neuen Link anfordern' }).click();
		await expect(page).toHaveURL('/forgot-password');
	});
});
