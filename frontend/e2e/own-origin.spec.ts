import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { watchOwnOrigin } from './own-origin';

// The shared `ownOrigin` fixture fails every test that contacts another server or violates the
// Content-Security-Policy. These tests make sure that it sees all important pages.

async function visit(page: Page, paths: string[]) {
	for (const path of paths) {
		await test.step(path, async () => {
			const response = await page.goto(path, { waitUntil: 'networkidle' });
			expect(response?.status()).toBe(200);
			await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
		});
	}
}

test('public pages load nothing from other servers', async ({ page, browser, baseURL }) => {
	const issues = await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=1');
	const issueId = (await issues.json()).data[0].id as number;
	const profile = await (await page.request.get('/api/v1/me/profile')).json();
	const visibility = (profile_public: boolean, collection_public: boolean) =>
		page.request.patch('/api/v1/me/profile/visibility', {
			data: { profile_public, collection_public }
		});
	const share = (enabled: boolean) =>
		page.request.put('/api/v1/me/list-shares/trade', {
			data: { enabled, show_edition: enabled, show_condition: enabled }
		});
	const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	const violations = await watchOwnOrigin(context, baseURL!);
	try {
		await visibility(true, true);
		const { token } = await (await share(true)).json();
		await visit(await context.newPage(), [
			'/',
			'/alpha',
			'/login',
			'/register',
			'/forgot-password',
			'/privacy',
			'/imprint',
			'/series',
			'/series/maddrax',
			`/issues/${issueId}`,
			`/users/${profile.id}`,
			`/users/${profile.id}/collection`,
			`/shared/${token}`,
			'/explore',
			'/explore/example',
			'/explore/statistics'
		]);
		expect(violations).toEqual([]);
	} finally {
		await share(false);
		await visibility(profile.profile_public, profile.collection_public);
		await context.close();
	}
});

test('authenticated pages load nothing from other servers', async ({ page }) => {
	await visit(page, [
		'/',
		'/collection',
		'/collection/add',
		'/collection/import',
		'/trades',
		'/trades/offers',
		'/trades/wanted',
		'/trades/wanted/add',
		'/messages',
		'/profile',
		'/account/data-export',
		'/admin/series',
		'/admin/import'
	]);
});

test('the check notices embedded third-party resources', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	const violations = await watchOwnOrigin(context, baseURL!);
	const page = await context.newPage();
	await page.goto('/login');
	expect(violations).toEqual([]);

	await page.evaluate(() => {
		const image = document.createElement('img');
		image.src = 'https://third-party.test/cover.jpg';
		document.body.append(image);
	});

	await expect.poll(() => violations.join('\n')).toContain('https://third-party.test');
	await context.close();
});
