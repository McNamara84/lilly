import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

interface SeriesProgress {
	series_id: number;
	read_count: number;
	published_count: number;
}

async function openMaddraxGrid(page: Page) {
	await page.goto('/collection/add');
	await page.getByTestId('series-card').filter({ hasText: 'Maddrax' }).click();
	await expect(page.getByTestId('series-status-grid')).toBeVisible();
	await expect(page.getByTestId('legend-read')).toBeVisible();
}

async function maddraxProgress(page: Page): Promise<SeriesProgress> {
	const response = await page.request.get('/api/v1/me/reading-progress');
	expect(response.ok()).toBe(true);
	const { series } = (await response.json()) as {
		series: (SeriesProgress & { series_slug: string })[];
	};
	return series.find((entry) => entry.series_slug === 'maddrax')!;
}

/** Restores the shared worker account even when an assertion fails. */
async function markAllUnread(page: Page) {
	const response = await page.request.get('/api/v1/me/reading-status');
	const { read_novel_ids: ids } = (await response.json()) as { read_novel_ids: number[] };
	for (const id of ids) {
		const reset = await page.request.put(`/api/v1/me/reading-status/${id}`, {
			data: { status: 'unread' }
		});
		expect(reset.ok()).toBe(true);
	}
}

test.describe('Reading status and progress', () => {
	test.beforeEach(async ({ page }) => markAllUnread(page));
	test.afterEach(async ({ page }) => markAllUnread(page));

	test('an issue outside the collection can be read, persists and updates the progress', async ({
		page
	}) => {
		const before = await maddraxProgress(page);
		expect(before.read_count).toBe(0);
		expect(before.published_count).toBeGreaterThan(0);
		await openMaddraxGrid(page);

		// Issue 2 is part of the catalogue, but of no seeded collection.
		const cell = page.getByRole('button', { name: /^Heft #2 / });
		await expect(cell).toHaveAttribute('data-status', 'missing');
		await cell.click();
		const toggle = page.getByRole('switch', { name: 'Gelesen' });
		await expect(toggle).toHaveAttribute('aria-checked', 'false');
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-checked', 'true');

		await page.keyboard.press('Escape');
		await expect(cell).toHaveAccessibleName(/Status: Fehlend\. Gelesen\./);
		await expect(cell).toHaveAttribute('data-status', 'missing');
		await expect(page.getByRole('progressbar', { name: /^Lesefortschritt / })).toHaveAccessibleName(
			new RegExp(`: 1 von ${before.published_count} erschienenen Romanen`)
		);

		await openMaddraxGrid(page);
		await expect(page.getByRole('button', { name: /^Heft #2 / })).toHaveAttribute(
			'data-read',
			'true'
		);

		await page.goto('/');
		await expect(page.getByTestId('reading-progress-section')).toContainText(
			`1 von ${before.published_count} gelesen`
		);
		await page.goto('/series/maddrax');
		await expect(page.getByTestId('issue-read')).toHaveCount(1);
	});

	test('the collection shows and changes the reading status without changing the entry', async ({
		page
	}) => {
		await page.goto('/collection');
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });
		const card = page.getByTestId('cover-card').first();
		const entryId = await card.getAttribute('data-entry-id');
		await expect(card.getByTestId('read-badge')).toHaveCount(0);

		await card.click();
		await page.getByRole('switch', { name: 'Gelesen' }).click();
		await expect(page.getByRole('switch', { name: 'Gelesen' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await page.keyboard.press('Escape');
		await expect(card.getByTestId('read-badge')).toBeVisible();
		await expect(card).toHaveAttribute('data-entry-id', entryId!);

		await page.reload();
		await expect(card.getByTestId('read-badge')).toBeVisible();
	});

	test('another account keeps its own reading status', async ({ page, anonymousRequest }) => {
		await openMaddraxGrid(page);
		await page.getByRole('button', { name: /^Heft #2 / }).click();
		await page.getByRole('switch', { name: 'Gelesen' }).click();
		await expect(page.getByRole('switch', { name: 'Gelesen' })).toHaveAttribute(
			'aria-checked',
			'true'
		);

		expect((await anonymousRequest.get('/api/v1/me/reading-status')).status()).toBe(401);
		const login = await anonymousRequest.post('/api/v1/auth/login', {
			data: { email: 'e2e-partner-0@lilly.app', password: 'e2e-partner-password' }
		});
		expect(login.ok()).toBe(true);
		const foreign = await anonymousRequest.get('/api/v1/me/reading-status');
		expect(await foreign.json()).toEqual({ read_novel_ids: [] });
	});

	test('reading controls and marks are accessible and fit narrow screens', async ({ page }) => {
		await openMaddraxGrid(page);
		await page.getByRole('button', { name: /^Heft #2 / }).click();
		await page.getByRole('switch', { name: 'Gelesen' }).click();
		await expect(page.getByRole('switch', { name: 'Gelesen' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		const section = page.getByRole('region', { name: 'Lesestatus' });
		await expect(section).toBeVisible();
		const sheet = new AxeBuilder({ page }).include('[aria-labelledby="sheet-reading-heading"]');
		expect((await sheet.analyze()).violations).toEqual([]);

		await page.keyboard.press('Escape');
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		for (const path of ['/collection/add', '/', '/series/maddrax']) {
			if (path === '/collection/add') await openMaddraxGrid(page);
			else await page.goto(path);
			await expect(page.getByTestId('reading-progress-bar').first()).toBeVisible();
			await page.setViewportSize({ width: 320, height: 700 });
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow, path).toBeLessThanOrEqual(0);
		}
	});
});

test.describe('Reference covers', () => {
	test.use({ serviceWorkers: 'block' });

	test('a cover that fails to load leaves a placeholder and all metadata', async ({ page }) => {
		await page.route('**/media/covers/**', (route) => route.fulfill({ status: 404 }));
		await page.goto('/collection');

		const card = page.getByTestId('cover-card').first();
		await expect(card.getByText('Kein Cover')).toBeVisible();
		await expect(card.locator('img')).toHaveCount(0);
		const box = await card.locator('[role="img"]').boundingBox();
		expect(box!.height / box!.width).toBeCloseTo(1.5, 1);
		await card.click();
		const sheet = page.getByTestId('issue-detail-sheet');
		await expect(sheet.getByText('Kein Cover')).toBeVisible();
		await expect(sheet.getByRole('heading', { level: 2 })).toBeVisible();
	});
});
