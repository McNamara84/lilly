import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// A renewal replaces the token of the session, so no test may use the one stored for the worker.
test.use({ storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }, testInfo) => {
	const login = await page.request.post('/api/v1/auth/login', {
		data: {
			email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
			password: 'e2e-partner-password'
		}
	});
	expect(login.ok()).toBe(true);
});

/** The browser removes this cookie after 15 minutes. */
const expireSession = (page: Page) => page.context().clearCookies({ name: 'access_token' });

test('an open page keeps working after the session cookie has expired', async ({
	page
}, testInfo) => {
	const issues = (await (
		await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=20')
	).json()) as { data: { id: number }[] };
	const issue = issues.data[testInfo.parallelIndex % issues.data.length];
	await page.goto(`/issues/${issue.id}`);

	await expireSession(page);
	await page.getByTestId('novel-star-3').click();
	await expect(page.getByText('Deine Bewertung: 3 von 5')).toBeVisible();

	// Pages opened without a reload show the data of the member, too.
	await expireSession(page);
	await page.getByTestId('collection-link').click();
	await expect(page).toHaveURL('/collection');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expireSession(page);
	await page.goBack();
	await expect(page.getByText('Deine Bewertung: 3 von 5')).toBeVisible();

	await page.getByTestId('withdraw-novel-rating').click();
	await expect(page.getByText('Bewertung entfernt.')).toBeVisible();
});

test('two open tabs renew the session one after the other', async ({ page, context }) => {
	await page.goto('/collection');
	await expect(page.getByTestId('main-navigation')).toBeVisible();
	const other = await context.newPage();
	await other.goto('/messages');
	await expect(other.getByTestId('main-navigation')).toBeVisible();

	await expireSession(page);
	await Promise.all([
		page.getByTestId('trades-link').click(),
		other.getByTestId('profile-link').click()
	]);
	await expect(page).toHaveURL('/trades');
	await expect(other).toHaveURL('/profile');
	for (const tab of [page, other]) {
		await tab.reload();
		await expect(tab.getByTestId('main-navigation')).toBeVisible();
	}
});

test('an ended session leads to the sign-in', async ({ page }) => {
	await page.goto('/collection');
	await expect(page.getByTestId('main-navigation')).toBeVisible();
	await page.context().clearCookies();
	// Returning to the tab asks for new notifications, which the server refuses.
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await expect(page).toHaveURL('/login?return_to=%2Fcollection');
	await expect(page.getByTestId('main-navigation')).toBeHidden();
});
