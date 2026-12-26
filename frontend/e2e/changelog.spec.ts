import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

async function expectReleaseNotes(page: Page, primary: string, theme: string) {
	const notes = page.getByTestId('release-notes');
	await expect(notes.getByRole('heading', { name: 'Initiale Alpha-Version' })).toBeVisible();
	await expect(notes).toContainText('Version 1.0.0a');
	await expect(notes.locator('time[datetime="2027-02-08"]')).toHaveText('8. Februar 2027');

	await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

	// The module follows the primary action and never widens the page.
	const action = (await page.getByTestId(primary).boundingBox())!;
	const module = (await notes.boundingBox())!;
	expect(module.y).toBeGreaterThan(action.y + action.height);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);

	const details = notes.locator('details').first();
	await expect(details).not.toHaveAttribute('open');
	await details.locator('summary').focus();
	await page.keyboard.press('Enter');
	await expect(details).toHaveAttribute('open');
	const results = await new AxeBuilder({ page }).include('[data-testid="release-notes"]').analyze();
	expect(results.violations).toEqual([]);
}

for (const { viewport, colorScheme } of [
	{ viewport: { width: 1280, height: 800 }, colorScheme: 'light' },
	{ viewport: { width: 320, height: 640 }, colorScheme: 'dark' }
] as const) {
	test.describe(`release notes at ${viewport.width} pixels in ${colorScheme} mode`, () => {
		test.use({ viewport, colorScheme });

		test('are visible on the dashboard', async ({ page }) => {
			await page.goto('/');
			await expect(page.getByTestId('welcome-header')).toBeVisible();
			await expectReleaseNotes(page, 'quick-links', colorScheme);
		});

		test.describe('without an account', () => {
			test.use({ storageState: { cookies: [], origins: [] } });

			test('are visible on the login page', async ({ page }) => {
				await page.goto('/login');
				await expect(page.getByTestId('email-input')).toBeEnabled();
				await expectReleaseNotes(page, 'submit-button', colorScheme);
			});
		});
	});
}
