import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
	clickBesideSheet,
	deleteOpenCopy,
	expectSheetClosed,
	openFilters
} from './collection-helpers';
import { expect, test } from './fixtures';
import { PNG } from './photo-helpers';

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
				await deleteOpenCopy(page);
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

interface Entry {
	id: number;
	issue_id: number;
	title: string;
	status: string;
	condition_grade: string | null;
	notes: string | null;
}

/** Other tests of the same worker leave this entry as they found it. */
async function firstEntry(page: Page): Promise<Entry> {
	const response = await page.request.get('/api/v1/me/collection?per_page=1');
	expect(response.ok()).toBe(true);
	return ((await response.json()) as { data: Entry[] }).data[0];
}

/** Two clicks at the same place within half a second count as a double click. */
const DOUBLE_CLICK_MS = 500;

async function openSheet(page: Page) {
	await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });
	const card = page.getByTestId('cover-card').first();
	await card.click();
	const sheet = page.getByTestId('issue-detail-sheet');
	await expect(sheet).toBeVisible({ timeout: 5000 });
	return { card, sheet };
}

for (const viewport of [
	{ width: 1280, height: 900 },
	{ width: 375, height: 812 }
]) {
	test.describe(`Detail Sheet Accessibility at ${viewport.width} px`, () => {
		test.use({ viewport });

		test('is a modal dialog named after the issue', async ({ page }) => {
			await page.goto('/collection');
			const { sheet } = await openSheet(page);

			expect(await sheet.evaluate((element) => element.matches(':modal'))).toBe(true);
			const title = await sheet.getByRole('heading', { level: 2 }).textContent();
			await expect(page.getByRole('dialog', { name: title!.trim() })).toBeVisible();
			await expect(sheet.getByRole('radiogroup')).toHaveCount(2);
			await expect(
				sheet.getByRole('radiogroup', { name: 'Status' }).getByRole('radio')
			).toHaveCount(3);
		});

		test('keeps the focus inside and returns it to the cell', async ({ page }) => {
			await page.goto('/collection/add?series=maddrax');
			const cell = page.getByTestId('series-status-cell').nth(3);
			await cell.focus();
			await page.keyboard.press('Enter');
			const sheet = page.getByTestId('issue-detail-sheet');
			await expect(sheet).toBeVisible();

			for (let step = 1; step <= 30; step++) {
				await page.keyboard.press('Tab');
				// The body stands for the browser's own controls.
				const inside = await page.evaluate(
					() =>
						document.activeElement === document.body ||
						document.activeElement!.closest('dialog') !== null
				);
				expect(inside, `focus after ${step} steps`).toBe(true);
			}

			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
			await expect(cell).toBeFocused();
		});

		test('changes status and condition with the arrow keys', async ({ page }) => {
			const original = await firstEntry(page);
			try {
				await page.request.patch(`/api/v1/me/collection/${original.id}`, {
					data: { status: 'owned', condition_grade: 'Z2' }
				});
				await page.goto('/collection');
				const { card, sheet } = await openSheet(page);
				await sheet.getByTestId('status-owned').focus();
				await page.keyboard.press('ArrowRight');
				await expect(sheet.getByTestId('status-duplicate')).toBeFocused();
				await expect(sheet.getByTestId('status-duplicate')).toBeChecked();
				await sheet.getByTestId('condition-chip-Z2').focus();
				await page.keyboard.press('ArrowRight');
				await expect(sheet.getByTestId('condition-chip-Z3')).toBeFocused();
				await expect(sheet.getByTestId('condition-chip-Z3')).toBeChecked();

				await sheet.getByTestId('save-button').focus();
				await page.keyboard.press('Enter');
				await expect(sheet).toBeHidden();
				await expect(card).toContainText('Z3');
				await expect
					.poll(async () => {
						const { status, condition_grade } = await firstEntry(page);
						return { status, condition_grade };
					})
					.toEqual({ status: 'duplicate', condition_grade: 'Z3' });
			} finally {
				const { status, condition_grade } = original;
				const restored = await page.request.patch(`/api/v1/me/collection/${original.id}`, {
					data: { status, condition_grade }
				});
				expect(restored.ok()).toBe(true);
			}
		});

		test('keeps the page behind in place', async ({ page }) => {
			await page.goto('/collection/add?series=maddrax');
			await expect(page.getByTestId('series-status-cell').first()).toBeVisible();
			const layout = () =>
				page.evaluate(() => ({
					scroll: window.scrollY,
					width: document.querySelector('main')!.getBoundingClientRect().width
				}));
			const before = await layout();
			await page.getByTestId('series-status-cell').first().click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();

			await page.mouse.move(10, 10);
			await page.mouse.wheel(0, 600);
			// Scrolling is not finished when the call returns.
			await page.waitForTimeout(300);
			expect(await layout()).toEqual(before);
		});

		test('Escape and a click beside it close an unchanged sheet at once', async ({ page }) => {
			await page.goto('/collection');
			const { card, sheet } = await openSheet(page);
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden({ timeout: 3000 });
			await expect(card).toBeFocused();

			await page.waitForTimeout(DOUBLE_CLICK_MS);
			await openSheet(page);
			await clickBesideSheet(page);
			await expect(sheet).toBeHidden();
		});

		test('the back button closes it and asks before it loses a note', async ({ page }) => {
			await page.goto('/');
			await page.goto('/collection');
			const { sheet } = await openSheet(page);
			const address = page.url();
			await page.goBack();
			await expect(sheet).toBeHidden();
			expect(page.url()).toBe(address);

			await page.waitForTimeout(DOUBLE_CLICK_MS);
			await openSheet(page);
			const note = page.getByTestId('notes-textarea');
			await note.fill('Noch nicht gespeichert');
			await page.goBack();
			const question = page.getByRole('alertdialog', { name: 'Änderungen verwerfen?' });
			await expect(question).toBeVisible();
			await question.getByRole('button', { name: 'Weiter bearbeiten' }).click();
			await expect(question).toBeHidden();
			await expect(note).toHaveValue('Noch nicht gespeichert');

			// Browsers close a dialog on repeated presses without asking the page.
			for (let press = 1; press <= 5; press++) await page.keyboard.press('Escape');
			await expect(sheet).toBeVisible();
			await expect(note).toHaveValue('Noch nicht gespeichert');

			// Whether the last press opened the question depends on the browser. It must be usable then.
			await expect(async () => {
				if (await question.isVisible()) {
					await question
						.getByRole('button', { name: 'Weiter bearbeiten' })
						.click({ timeout: 1000 });
				}
				await expect(question).toBeHidden({ timeout: 1000 });
			}).toPass();
			await page.goBack();
			await question.getByRole('button', { name: 'Verwerfen' }).click();
			await expect(sheet).toBeHidden();
			expect(page.url()).toBe(address);
		});

		for (const way of ['the close button', 'Verwerfen', 'the page beside it'] as const) {
			test(`a double click on ${way} does not reach what lies behind`, async ({ page }) => {
				const sheet = page.getByTestId('issue-detail-sheet');
				const theme = () => page.locator('html').getAttribute('data-theme');
				let themeBefore: string | null = null;
				await page.addInitScript(() => {
					const clicks: number[] = [];
					window.addEventListener('click', (event) => clicks.push(event.timeStamp), true);
					Object.assign(window, { clicks });
				});

				// An overloaded computer may leave too much time between the clicks.
				await expect(async () => {
					await page.goto('/collection/add?series=maddrax');
					const cell = page.getByTestId('series-status-cell').nth(3);
					await expect(cell).toBeVisible();
					themeBefore = await theme();
					// The sheet covers the cell on a narrow screen.
					const box = (await cell.boundingBox())!;
					let spot = viewport.width === 1280 ? { x: box.x + 5, y: box.y + 5 } : { x: 10, y: 10 };
					await cell.click();
					let button = sheet.getByTestId('sheet-close-button');
					if (way === 'Verwerfen') {
						await sheet.getByTestId('notes-textarea').fill('Nicht gespeichert');
						await page.keyboard.press('Escape');
						button = page.getByRole('button', { name: 'Verwerfen' });
					}
					if (way !== 'the page beside it') {
						const { x, y, width, height } = (await button.boundingBox())!;
						spot = { x: x + width / 2, y: y + height / 2 };
					}

					// Users do not wait until the page has handled the first click.
					const first = page.mouse.click(spot.x, spot.y);
					await page.waitForTimeout(120);
					await Promise.all([first, page.mouse.click(spot.x, spot.y)]);
					const [one, two] = await page.evaluate(() =>
						(window as unknown as { clicks: number[] }).clicks.slice(-2)
					);
					expect(two - one).toBeLessThan(DOUBLE_CLICK_MS);
				}).toPass();

				await expectSheetClosed(page);
				// Opening another issue would take a moment.
				await page.waitForTimeout(DOUBLE_CLICK_MS);
				await expect(sheet).toBeHidden();
				expect(await theme()).toBe(themeBefore);
				await expect(page).toHaveURL('/collection/add?series=maddrax');
			});
		}

		for (const colorScheme of ['light', 'dark'] as const) {
			test(`has no accessibility violations in the ${colorScheme} theme`, async ({ page }) => {
				await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
				const original = await firstEntry(page);
				const photos = `/api/v1/me/collection/${original.id}/photos`;
				let photoId: number | undefined;
				const violations = async () => (await new AxeBuilder({ page }).analyze()).violations;
				try {
					await page.request.patch(`/api/v1/me/collection/${original.id}`, {
						data: { status: 'owned', condition_grade: 'Z2' }
					});
					const uploaded = await page.request.post(photos, {
						multipart: { photo: { name: 'photo.png', mimeType: 'image/png', buffer: PNG } }
					});
					expect(uploaded.ok()).toBe(true);
					photoId = ((await uploaded.json()) as { id: number }).id;

					await page.goto('/collection');
					await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
					const { sheet } = await openSheet(page);
					const thumbnail = sheet.getByRole('button', { name: 'Foto 1 vergrößern' });
					await expect(thumbnail).toBeVisible();
					expect(await violations(), 'detail sheet').toEqual([]);

					// WebKit does not focus buttons on a click, so only a key press can return the focus.
					await thumbnail.press('Enter');
					await expect(page.getByTestId('photo-dialog')).toBeVisible();
					expect(await violations(), 'photo viewer').toEqual([]);
					await page.keyboard.press('Escape');
					await expect(page.getByTestId('photo-dialog')).toBeHidden();
					await expect(sheet).toBeVisible();
					await expect(thumbnail).toBeFocused();

					await page.getByTestId('delete-button').press('Enter');
					await expect(page.getByTestId('confirm-dialog')).toBeVisible();
					await expect(page.getByTestId('cancel-button')).toBeFocused();
					expect(await violations(), 'question').toEqual([]);
					await page.keyboard.press('Escape');
					await expect(page.getByTestId('confirm-dialog')).toBeHidden();
					await expect(page.getByTestId('delete-button')).toBeFocused();
				} finally {
					if (photoId !== undefined) await page.request.delete(`${photos}/${photoId}`);
					const { status, condition_grade } = original;
					const restored = await page.request.patch(`/api/v1/me/collection/${original.id}`, {
						data: { status, condition_grade }
					});
					expect(restored.ok()).toBe(true);
				}
			});
		}
	});
}
