import { expect, test } from './fixtures';

test('the bell lists the notifications of the member', async ({ page }) => {
	await page.goto('/trades');
	const listed = page.waitForResponse(
		(response) => new URL(response.url()).pathname === '/api/v1/me/notifications'
	);
	await page.getByRole('button', { name: /^Benachrichtigungen/ }).click();
	expect((await listed).status()).toBe(200);

	// Other tests of this worker may already have created matches for its account.
	const popover = page.getByTestId('notification-popover');
	await expect(
		popover
			.getByText('Keine Benachrichtigungen.')
			.or(popover.getByRole('button', { name: /Tausch|Nachricht/ }).first())
	).toBeVisible();
	await expect(popover.getByRole('alert')).toHaveCount(0);
});
