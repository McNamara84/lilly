import type { Page } from '@playwright/test';
import { expect, test, unauthenticatedTest } from './fixtures';

const WIDTHS = [320, 375];
const PUBLIC_PAGES = [
	'/',
	'/alpha',
	'/login',
	'/register',
	'/forgot-password',
	'/reset-password',
	'/recover-account',
	'/privacy',
	'/imprint',
	'/series',
	'/series/john-sinclair',
	'/explore',
	'/explore/statistics'
];
const MEMBER_PAGES = [
	'/',
	'/collection',
	'/collection/add?series=maddrax',
	'/collection/import',
	'/series/maddrax',
	'/trades',
	'/trades/offers',
	'/trades/wanted',
	'/trades/wanted/add',
	'/messages',
	'/profile',
	'/account/security',
	'/account/data-export',
	'/account/deletion',
	'/admin',
	'/admin/import',
	'/admin/series',
	'/admin/trades',
	'/admin/reports',
	'/admin/warnings'
];

/** The whole page must fit, because a phone zooms out or scrolls sideways otherwise. */
async function expectToFit(page: Page, path: string) {
	await page.setViewportSize({ width: WIDTHS[0], height: 640 });
	await page.goto(path);
	await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
	await page.waitForLoadState('networkidle');
	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 640 });
		const { scrollWidth, clientWidth, protruding } = await page.evaluate(() => {
			const { scrollWidth, clientWidth } = document.documentElement;
			const protruding = [...document.querySelectorAll('body *')]
				.map((element) => ({ element, right: element.getBoundingClientRect().right }))
				.filter(({ right }) => right > clientWidth)
				.sort((left, right) => right.right - left.right)
				.slice(0, 3)
				.map(
					({ element, right }) => `${element.outerHTML.slice(0, 120)} (${Math.round(right)} px)`
				);
			return { scrollWidth, clientWidth, protruding };
		});
		expect(scrollWidth, `${path} at ${width} px: ${protruding.join('\n')}`).toBe(clientWidth);
	}
}

unauthenticatedTest.describe('public pages fit on a phone', () => {
	for (const path of PUBLIC_PAGES) {
		unauthenticatedTest(path, async ({ page }) => {
			// The test data is too short for the many pages of the real series.
			await page.route('**/api/v1/series/john-sinclair/issues?*', async (route) => {
				// Playwright cannot decode zstd, which Firefox accepts.
				const headers = { ...route.request().headers(), 'accept-encoding': 'gzip' };
				const response = await route.fetch({ headers });
				await route.fulfill({ response, json: { ...(await response.json()), total: 2_529 } });
			});
			await expectToFit(page, path);
		});
	}
});

test.describe('member pages fit on a phone', () => {
	for (const path of MEMBER_PAGES) {
		test(path, async ({ page }) => expectToFit(page, path));
	}

	test('an issue and a public profile', async ({ page }) => {
		const issues = await page.request.get('/api/v1/series/maddrax/issues?per_page=1');
		await expectToFit(page, `/issues/${(await issues.json()).data[0].id}`);
		const { id } = await (await page.request.get('/api/v1/auth/me')).json();
		await expectToFit(page, `/users/${id}`);
		await expectToFit(page, `/users/${id}/collection`);
	});
});
