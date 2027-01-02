import type { Page } from '@playwright/test';
import { expectReadable } from './contrast';
import { expect, test, unauthenticatedTest } from './fixtures';

const PUBLIC_PAGES = [
	'/',
	'/alpha',
	'/login',
	'/register',
	'/forgot-password',
	'/reset-password',
	'/privacy'
];
const MEMBER_PAGES = [
	'/collection',
	'/collection/add',
	'/collection/import',
	'/trades',
	'/trades/wanted/add',
	'/messages',
	'/profile',
	'/series/maddrax',
	'/admin/import',
	'/issues/999999'
];

/** The measurement needs the finished page. */
async function open(page: Page, path: string) {
	await page.goto(path);
	await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
	await page.waitForLoadState('networkidle');
}

for (const colorScheme of ['light', 'dark'] as const) {
	unauthenticatedTest.describe(`readable public pages, ${colorScheme}`, () => {
		unauthenticatedTest.use({ colorScheme, reducedMotion: 'reduce' });

		for (const path of PUBLIC_PAGES) {
			unauthenticatedTest(path, async ({ page }) => {
				await open(page, path);
				await expectReadable(page);
			});
		}

		unauthenticatedTest('/login with errors', async ({ page }) => {
			await open(page, '/login');
			await page.getByTestId('submit-button').click();
			await expect(page.locator('#email-error')).toBeVisible();
			await expectReadable(page);
			await page.getByLabel('E-Mail').fill('niemand@example.com');
			await page.getByLabel('Passwort').fill('falsches-passwort');
			await page.getByTestId('submit-button').click();
			await expect(page.getByTestId('login-error')).toBeVisible();
			await expectReadable(page);
		});

		unauthenticatedTest('/register with errors', async ({ page }) => {
			await open(page, '/register');
			await page.getByLabel('Passwort', { exact: true }).fill('abc');
			await page.getByRole('button', { name: 'Registrieren', exact: true }).click();
			await expect(page.locator('#email-error')).toBeVisible();
			await expect(page.getByTestId('password-strength')).toBeVisible();
			await expectReadable(page);
		});
	});

	test.describe(`readable member pages, ${colorScheme}`, () => {
		test.use({ colorScheme, reducedMotion: 'reduce' });

		for (const path of MEMBER_PAGES) {
			test(path, async ({ page }) => {
				await open(page, path);
				await expectReadable(page);
			});
		}

		test('/ with an empty bar', async ({ page }) => {
			await page.route('**/api/v1/me/collection/stats*', async (route) => {
				const response = await route.fetch();
				const stats = await response.json();
				for (const series of stats.series_stats)
					Object.assign(series, { owned_count: 0, progress_percent: 0 });
				await route.fulfill({ response, json: stats });
			});
			await open(page, '/');
			await expect(page.locator('[role="progressbar"][aria-valuenow="0"]').first()).toBeVisible();
			await expectReadable(page);
		});

		test('an issue', async ({ page }) => {
			await open(page, '/series/maddrax');
			await page.getByTestId('issue-card').first().click();
			await expect(page.getByTestId('issue-detail-header')).toBeVisible();
			await page.waitForLoadState('networkidle');
			await expectReadable(page);
		});

		test('/profile with an error', async ({ page }) => {
			await open(page, '/profile');
			await page.getByTestId('profile-display-name-input').fill('x');
			await page.getByTestId('save-profile').click();
			await expect(page.locator('#display-name-error')).toBeVisible();
			await expectReadable(page);
		});

		test('the open menu for the colour scheme', async ({ page }) => {
			await open(page, '/');
			await page.getByTestId('theme-button').click();
			await expect(page.getByTestId('theme-menu')).toBeVisible();
			await expectReadable(page);
		});

		test('the menus of the header above covers', async ({ page }) => {
			await open(page, '/series/john-sinclair');
			for (const [button, menu] of [
				[/^Farbschema/, 'theme-menu'],
				[/^Benachrichtigungen/, 'notification-popover']
			] as const) {
				await page.getByRole('button', { name: button }).click();
				// The colours of a cover are unknown, so nothing may shine through.
				await expect(page.getByTestId(menu)).toHaveCSS('background-color', /^rgb\(/);
				await page.keyboard.press('Escape');
			}
		});

		test('the line about a lost connection', async ({ page, context }) => {
			await open(page, '/profile');
			await context.setOffline(true);
			await expect(page.getByTestId('offline-status')).toBeVisible();
			await expectReadable(page);
		});

		test('a highlighted issue and a number without an issue', async ({ page }) => {
			await open(page, '/series/john-sinclair');
			await page.getByTestId('issue-jump-input').fill('9999');
			await page.keyboard.press('Enter');
			await expect(page.getByTestId('issue-jump-error')).toBeVisible();
			await expectReadable(page);
			await page.getByTestId('issue-jump-input').fill('3');
			await page.keyboard.press('Enter');
			await expect(page.locator('[data-highlighted]')).toBeVisible();
			await expectReadable(page);
		});

		test('fields and chips of an open copy', async ({ page }) => {
			await open(page, '/collection/add?series=maddrax');
			await page.getByTestId('series-status-cell').first().click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
			await expectReadable(page);
		});
	});
}
