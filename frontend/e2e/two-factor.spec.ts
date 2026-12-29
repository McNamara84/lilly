import { createHmac, randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { mailpitContext, verifyAddress, waitForMail } from './mailpit';

// The test signs in with its own account.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

/** What an authenticator app calculates (RFC 6238), optionally for one of the next periods. */
function totp(secret: string, periodsAhead = 0): string {
	const bits = [...secret.replaceAll(/\s/g, '')]
		.map((char) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0'))
		.join('');
	const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + periodsAhead));
	const mac = createHmac('sha1', key).update(counter).digest();
	const value = mac.readUInt32BE(mac[19] & 0xf) & 0x7fffffff;
	return String(value % 1_000_000).padStart(6, '0');
}

async function registerWithPassword(request: APIRequestContext, email: string, password: string) {
	const options = (await (await request.get('/api/v1/auth/options')).json()) as {
		privacy_policy: { version: string };
	};
	const response = await request.post('/api/v1/auth/register', {
		data: {
			display_name: 'Zwei Faktoren',
			email,
			password,
			password_confirmation: password,
			privacy_consent: true,
			privacy_policy_version: options.privacy_policy.version
		}
	});
	expect(response.status()).toBe(201);
}

async function enterPassword(page: Page, email: string, password: string, address = '/login') {
	await page.goto(address);
	await page.getByTestId('email-input').fill(email);
	await page.getByTestId('password-input').fill(password);
	await page.getByTestId('submit-button').click();
}

async function expectAccessible(page: Page) {
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations).toEqual([]);
}

test('an authenticator app protects the password sign-in until it is switched off', async ({
	page,
	anonymousRequest,
	playwright
}) => {
	const id = randomUUID();
	const email = `two-factor-${id}@example.test`;
	const password = `Cedar-Falcon-29-Museum!-${id}`;
	const mailpit = await mailpitContext(playwright);
	try {
		await registerWithPassword(anonymousRequest, email, password);
		await verifyAddress(mailpit, anonymousRequest, email);
		await enterPassword(page, email, password);
		await expect(page).toHaveURL('/');

		await page.goto('/account/security');
		await page.getByTestId('two-factor-enable').click();
		const secret = await page.getByTestId('two-factor-secret').innerText();
		await expectAccessible(page);
		await page.getByTestId('two-factor-code').fill(totp(secret));
		await page.getByTestId('two-factor-confirm').click();
		const codes = page.getByTestId('recovery-code-list').getByRole('listitem');
		await expect(codes).toHaveCount(10);
		await expectAccessible(page);
		const recoveryCode = await codes.first().innerText();
		await page.getByTestId('recovery-codes-saved').click();
		await expect(page.getByTestId('two-factor-status')).toContainText('Eingeschaltet');
		await waitForMail(mailpit, email, 'Zwei-Faktor-Anmeldung für dein LILLY-Konto eingerichtet');

		// The password alone creates no session, not even after a reload.
		const requested = '/collection/add?series=maddrax';
		await page.context().clearCookies();
		await enterPassword(page, email, password, requested);
		await expect(page.getByTestId('two-factor-code')).toBeFocused();
		await expectAccessible(page);
		expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
		await page.getByTestId('two-factor-code').fill('000000');
		await page.getByTestId('two-factor-login-submit').click();
		await expect(page.getByTestId('two-factor-login-error')).toBeVisible();
		// The code of this period was used for the setup, so the app is asked for the next one.
		await page.getByTestId('two-factor-code').fill(totp(secret, 1));
		await page.getByTestId('two-factor-login-submit').click();
		await expect(page).toHaveURL(requested);

		await page.goto('/account/security');
		await page.getByTestId('two-factor-disable').click();
		await page.getByTestId('two-factor-toggle-recovery').click();
		await page.getByTestId('two-factor-code').fill(recoveryCode);
		await page.getByTestId('two-factor-change-submit').click();
		await expect(page.getByTestId('two-factor-notice')).toContainText('ausgeschaltet');
		await page.context().clearCookies();
		await enterPassword(page, email, password);
		await expect(page).toHaveURL('/');
	} finally {
		await mailpit.dispose();
	}
});
