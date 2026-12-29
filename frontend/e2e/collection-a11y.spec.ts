import AxeBuilder from '@axe-core/playwright';
import { openFilters } from './collection-helpers';
import { expect, test } from './fixtures';

// ---------------------------------------------------------------------------
// Collection page accessibility
// ---------------------------------------------------------------------------

test.describe('Collection Page Accessibility', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/collection');
	});

	test('has no automatically detectable accessibility violations', async ({ page }) => {
		// Wait for content to render
		await expect(page.getByTestId('collection-title')).toBeVisible();
		const results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);
	});

	test('has no accessibility violations with open filters on a phone', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden();
		await openFilters(page);
		const results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);

		await page.keyboard.press('Escape');
		await expect(page.getByTestId('metadata-filters')).toBeHidden();
		await expect(page.getByTestId('advanced-filter-toggle')).toBeFocused();
	});

	for (const colorScheme of ['light', 'dark'] as const) {
		// Axe does not check the borders of fields (WCAG 1.4.11).
		test(`shows where to type in the ${colorScheme} filter panel`, async ({ page }) => {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width: 375, height: 812 });
			await page.reload();
			await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
			await openFilters(page);

			const contrasts = await page.getByTestId('metadata-filters').evaluate((panel) => {
				const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
				const surface = channels(getComputedStyle(panel).backgroundColor);
				const luminance = (color: number[]) => {
					const [red, green, blue] = color.slice(0, 3).map((value, index) => {
						const visible = value * (color[3] ?? 1) + surface[index] * (1 - (color[3] ?? 1));
						const share = visible / 255;
						return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
					});
					return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
				};
				return [...panel.querySelectorAll('input, select')].map((field) => {
					const values = [luminance(channels(getComputedStyle(field).borderTopColor))];
					values.push(luminance(surface));
					return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
				});
			});

			expect(contrasts.length).toBeGreaterThanOrEqual(5);
			expect(Math.min(...contrasts)).toBeGreaterThanOrEqual(3);
		});
	}

	test('has a proper heading hierarchy', async ({ page }) => {
		const h1 = page.getByRole('heading', { level: 1 });
		await expect(h1).toBeVisible();
		await expect(h1).toHaveText('Meine Sammlung');
	});

	test('has a descriptive page title', async ({ page }) => {
		await expect(page).toHaveTitle(/Meine Sammlung.*LILLY/);
	});

	test('filter bar labels are accessible', async ({ page }) => {
		await openFilters(page);

		// Series dropdown has an associated sr-only label
		const seriesSelect = page.getByLabel(/serie/i);
		await expect(seriesSelect).toBeVisible();

		// Sort dropdown has an associated sr-only label
		const sortSelect = page.getByLabel(/sortierung/i);
		await expect(sortSelect).toBeVisible();

		// Every metadata filter has a visible associated label
		await expect(page.getByLabel('Heftnummer', { exact: true })).toBeVisible();
		await expect(page.getByLabel(/^Zustand/i)).toBeVisible();
		await expect(page.getByLabel('Titel', { exact: true })).toBeVisible();
		await expect(page.getByLabel('Autor', { exact: true })).toBeVisible();
	});

	test('status filter uses radiogroup role', async ({ page }) => {
		const radiogroup = page.getByRole('radiogroup', { name: /status/i });
		await expect(radiogroup).toBeVisible();

		// Each chip should have role="radio"
		const radios = radiogroup.getByRole('radio');
		const count = await radios.count();
		expect(count).toBeGreaterThanOrEqual(4);
	});

	test('sort direction toggle has descriptive aria-label', async ({ page }) => {
		await openFilters(page);
		const toggle = page.getByTestId('sort-dir-toggle');
		const label = await toggle.getAttribute('aria-label');
		expect(label).toMatch(/aufsteigend|absteigend/i);
	});

	test('FAB link is keyboard accessible', async ({ page }) => {
		const fab = page.getByTestId('collection-fab');
		await fab.focus();
		await expect(fab).toBeFocused();
		await expect(fab).toHaveText(/Hinzufügen/);
	});
});

// ---------------------------------------------------------------------------
// Add page accessibility
// ---------------------------------------------------------------------------

test.describe('Add to Collection Page Accessibility', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/collection/add');
	});

	test('has no automatically detectable accessibility violations', async ({ page }) => {
		await expect(page.getByTestId('add-title')).toBeVisible();
		const results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);
	});

	test('has a proper heading hierarchy', async ({ page }) => {
		const h1 = page.getByRole('heading', { level: 1 });
		await expect(h1).toBeVisible();
		await expect(h1).toHaveText('Serie wählen');
	});

	test('has a descriptive page title', async ({ page }) => {
		await expect(page).toHaveTitle(/Serienraster.*LILLY/);
	});

	test('series cards are keyboard navigable', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').first();
		await expect(firstCard).toBeVisible();

		// Series cards are <button> elements, so they should be focusable
		await firstCard.focus();
		await expect(firstCard).toBeFocused();
	});

	test('status cells have descriptive aria-labels', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCell = page.getByTestId('series-status-cell').first();
		await expect(firstCell).toBeVisible();

		const ariaLabel = await firstCell.getAttribute('aria-label');
		expect(ariaLabel).toBeTruthy();
		// Should contain "Heft #" pattern
		expect(ariaLabel).toMatch(/Heft #\d+/);
		expect(ariaLabel).toMatch(/Status: (Vorhanden|Doppelt\/Tauschbar|Gesucht|Fehlend)/);

		const results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);
	});

	test('saved detail changes announce a status notification', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCell = page.getByTestId('series-status-cell').first();
		await expect(firstCell).toBeVisible();
		const originalStatus = await firstCell.getAttribute('data-status');

		try {
			await firstCell.click();
			await page.getByTestId('status-wanted').click();
			await page.getByTestId('save-button').click();

			const toast = page.getByTestId('toast');
			await expect(toast).toBeVisible({ timeout: 5000 });
			await expect(toast).toHaveAttribute('role', 'status');
		} finally {
			await firstCell.click();
			if (originalStatus === 'missing') {
				await page.getByTestId('delete-button').click();
			} else {
				await page.getByTestId(`status-${originalStatus}`).click();
				await page.getByTestId('save-button').click();
			}
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
			await expect(firstCell).toHaveAttribute('data-status', originalStatus ?? 'missing');
		}
	});
});

// ---------------------------------------------------------------------------
// Detail sheet accessibility
// ---------------------------------------------------------------------------

test.describe('Detail Sheet Accessibility', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/collection');
	});

	test('detail sheet uses dialog role with aria-modal', async ({ page }) => {
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		const sheet = page.getByTestId('issue-detail-sheet');
		await expect(sheet).toBeVisible({ timeout: 5000 });

		await expect(sheet).toHaveAttribute('role', 'dialog');
		await expect(sheet).toHaveAttribute('aria-modal', 'true');
	});

	test('detail sheet has descriptive aria-label', async ({ page }) => {
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		const sheet = page.getByTestId('issue-detail-sheet');
		await expect(sheet).toBeVisible({ timeout: 5000 });

		const label = await sheet.getAttribute('aria-label');
		expect(label).toMatch(/Heftdetails:/);
	});

	test('detail sheet status buttons use radiogroup pattern', async ({ page }) => {
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });

		const radiogroup = page.getByTestId('issue-detail-sheet').getByRole('radiogroup');
		await expect(radiogroup).toBeVisible();

		const radios = radiogroup.getByRole('radio');
		expect(await radios.count()).toBe(3);
	});

	test('Escape key closes detail sheet', async ({ page }) => {
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });

		await page.keyboard.press('Escape');
		await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 3000 });
	});

	test('backdrop is presentational (not a button)', async ({ page }) => {
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		const backdrop = page.getByTestId('detail-sheet-backdrop');
		await expect(backdrop).toBeVisible({ timeout: 5000 });

		const role = await backdrop.getAttribute('role');
		expect(role).toBe('none');
	});
});
