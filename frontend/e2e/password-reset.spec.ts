import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { linkFromMail, mailpitContext, verifyAddress, waitForMail } from './mailpit';

test('password reset email changes the password exactly once', async ({
	page,
	request,
	playwright
}) => {
	const id = randomUUID();
	const email = `password-reset-${id}@example.test`;
	const oldPassword = `Amber-Comet-47-Library!-${id}`;
	const newPassword = `Harbor-Violet-83-Archive!-${id}`;
	const mailpit = await mailpitContext(playwright);

	try {
		const optionsResponse = await request.get('/api/v1/auth/options');
		expect(optionsResponse.ok()).toBe(true);
		const options = (await optionsResponse.json()) as { privacy_policy: { version: string } };
		const registration = await request.post('/api/v1/auth/register', {
			data: {
				display_name: 'Reset E2E Collector',
				email,
				password: oldPassword,
				password_confirmation: oldPassword,
				privacy_consent: true,
				privacy_policy_version: options.privacy_policy.version
			}
		});
		expect(registration.status()).toBe(201);

		await verifyAddress(mailpit, request, email);

		await page.goto('/forgot-password');
		await page.getByLabel('E-Mail').fill(email);
		await page.getByRole('button', { name: 'Link anfordern' }).click();
		await expect(page.getByTestId('reset-request-success')).toBeVisible();

		const resetMail = await waitForMail(mailpit, email, 'Setze dein LILLY-Passwort zurück');
		const resetUrl = linkFromMail(resetMail, '/reset-password');
		await page.goto(resetUrl);
		await page.getByTestId('new-password-input').fill(newPassword);
		await page.getByTestId('new-password-confirmation-input').fill(newPassword);
		await page.getByRole('button', { name: 'Passwort ändern' }).click();
		await expect(page).toHaveURL(/\/login\?reset=true$/);
		await expect(page.getByTestId('login-success')).toBeVisible();

		const oldLogin = await request.post('/api/v1/auth/login', {
			data: { email, password: oldPassword }
		});
		expect(oldLogin.status()).toBe(401);
		const newLogin = await request.post('/api/v1/auth/login', {
			data: { email, password: newPassword }
		});
		expect(newLogin.ok()).toBe(true);

		await page.goto(resetUrl);
		await page.getByTestId('new-password-input').fill(`${newPassword}-second-use`);
		await page.getByTestId('new-password-confirmation-input').fill(`${newPassword}-second-use`);
		await page.getByRole('button', { name: 'Passwort ändern' }).click();
		await expect(page.getByTestId('reset-confirm-error')).toContainText(
			'ungültig, abgelaufen oder wurde bereits verwendet'
		);
	} finally {
		await mailpit.dispose();
	}
});
