import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { Series } from '../src/lib/api/series';
import { test, expect } from './fixtures';

const VIEWPORTS = [
	{ name: 'phone', width: 360, height: 740, columns: 1 },
	{ name: 'tablet', width: 768, height: 1024, columns: 2 },
	{ name: 'laptop', width: 1366, height: 768, columns: 3 },
	{ name: 'ultrawide', width: 2560, height: 1080, columns: 4 }
];

/** Replaces the catalogue with copies of the real Maddrax record. */
async function mockSeries(page: Page, names: string[], overrides: Partial<Series> = {}) {
	const response = await page.request.get('/api/v1/series');
	const catalogue = (await response.json()) as Series[];
	const template = catalogue.find((series) => series.slug === 'maddrax')!;
	await page.route('**/api/v1/series', (route) =>
		route.fulfill({
			json: names.map((name, index) => ({
				...template,
				id: 9000 + index,
				slug: `layout-${index}`,
				name,
				...overrides
			}))
		})
	);
}

function cards(page: Page) {
	return page.getByTestId('series-card');
}

test.describe('Series selector', () => {
	test.use({ serviceWorkers: 'block' });

	for (const theme of ['light', 'dark'] as const) {
		test(`shows the undistorted Maddrax logo from the own origin in the ${theme} theme`, async ({
			page,
			baseURL
		}) => {
			const foreignRequests: string[] = [];
			page.on('request', (request) => {
				const url = new URL(request.url());
				if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL!).origin) {
					foreignRequests.push(request.url());
				}
			});
			await page.emulateMedia({ colorScheme: theme });
			await page.goto('/collection/add');

			const card = cards(page).filter({ hasText: 'Maddrax' });
			const logo = card.getByTestId('series-logo-image');
			await expect(card.getByTestId('series-monogram')).toBeHidden();
			await expect(logo).toBeVisible();
			await expect(logo).toHaveCSS('object-fit', 'contain');
			await expect(logo).toHaveCSS('opacity', '1');
			expect(
				await logo.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])
			).toEqual([640, 256]);
			await expect(card.getByTestId('series-logo')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
			await expect(card).toContainText('Laufend');
			await expect(card).toContainText('Hefte');
			await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

			const results = await new AxeBuilder({ page }).analyze();
			expect(results.violations).toEqual([]);
			expect(foreignRequests).toEqual([]);
		});
	}

	for (const viewport of VIEWPORTS) {
		test(`stays centred and balanced on a ${viewport.name} viewport`, async ({ page }) => {
			await page.setViewportSize(viewport);
			for (const count of [1, 2, 3, 17]) {
				await page.unrouteAll();
				const names = Array.from({ length: count }, (_, index) => `Serie ${index + 1}`);
				await mockSeries(page, names);
				await page.goto('/collection/add');
				await expect(cards(page)).toHaveCount(count);
				await expect(cards(page).locator('h2')).toHaveText(names);

				const content = (await page.getByTestId('series-selector').locator('..').boundingBox())!;
				const boxes = await cards(page).evaluateAll((elements) =>
					elements.map((element) => {
						const { left, right, top, width, height } = element.getBoundingClientRect();
						return { left, right, top, width, height };
					})
				);
				const columns = Math.min(count, viewport.columns);
				expect(new Set(boxes.map((box) => Math.round(box.left))).size).toBe(columns);
				for (const box of boxes) {
					expect(box.width).toBeLessThanOrEqual(24 * 16);
					expect(box.width).toBeGreaterThanOrEqual(16 * 16);
				}
				const left = Math.min(...boxes.map((box) => box.left));
				const right = Math.max(...boxes.map((box) => box.right));
				expect(Math.abs(left + right - (2 * content.x + content.width))).toBeLessThanOrEqual(2);
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth
					)
				).toBeLessThanOrEqual(0);
			}
		});
	}

	test('keeps the layout and selection when a logo is slow, broken or absent', async ({ page }) => {
		const release = Promise.withResolvers<void>();
		await page.route('**/series-logos/**', async (route) => {
			await release.promise;
			await route.fulfill({ status: 404, body: '' });
		});
		// The held logo request can delay the load event until it is released below.
		await page.goto('/collection/add', { waitUntil: 'domcontentloaded' });
		const card = cards(page).filter({ hasText: 'Maddrax' });
		const fallback = card.getByTestId('series-monogram');

		await expect(fallback).toHaveText('M');
		const slow = await card.boundingBox();
		release.resolve();
		await expect(card.getByTestId('series-logo-image')).toHaveCount(0);
		await expect(fallback).toBeVisible();
		expect(await card.boundingBox()).toEqual(slow);

		await mockSeries(page, ['Perry Rhodan'], { logo: null });
		await page.reload();
		await expect(cards(page).getByTestId('series-monogram')).toHaveText('PR');
		await expect(cards(page).getByTestId('series-logo-image')).toHaveCount(0);

		await page.unrouteAll();
		await page.reload();
		await cards(page).filter({ hasText: 'Maddrax' }).click();
		await expect(page.getByTestId('series-status-grid')).toBeVisible();
	});

	test('is operable by keyboard with a visible focus ring and without motion', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.goto('/collection/add');
		const card = cards(page).filter({ hasText: 'Maddrax' });
		await expect(card).toBeVisible();

		await card.hover();
		await expect(card).toHaveCSS('translate', 'none');
		await card.focus();
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Tab');
		await expect(card).toBeFocused();
		await expect(card).toHaveCSS('outline-style', 'solid');
		await expect(card).toHaveCSS('outline-width', '3px');
		await page.keyboard.press('Enter');

		await expect(page.getByTestId('series-status-grid')).toBeVisible();
	});
});
