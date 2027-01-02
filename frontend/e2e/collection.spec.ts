import { clickBesideSheet, deleteOpenCopy, openFilters } from './collection-helpers';
import { expect, test, unauthenticatedTest } from './fixtures';
import { isReachable } from './layout-helpers';
import { expectSyncState, waitForOfflineData } from './pwa-helpers';

// ---------------------------------------------------------------------------
// Collection overview page
// ---------------------------------------------------------------------------

test.describe('Collection Overview', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
	});

	test('header nav link navigates to collection page', async ({ page }) => {
		const link = page.getByTestId('collection-link');
		await expect(link).toBeVisible();
		await link.click();
		await expect(page).toHaveURL(/\/collection$/);
	});

	test('collection page renders title and FAB', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('collection-title')).toHaveText('Meine Sammlung');
		await expect(page.getByTestId('collection-fab')).toBeVisible();
		await expect(page.getByTestId('collection-fab')).toHaveText(/Hinzufügen/);
	});

	test('collection page has correct document title', async ({ page }) => {
		await page.goto('/collection');
		await expect(page).toHaveTitle(/Meine Sammlung.*LILLY/);
	});

	test('FAB navigates to add page', async ({ page }) => {
		await page.goto('/collection');
		await page.getByTestId('collection-fab').click();
		await expect(page).toHaveURL(/\/collection\/add$/);
	});

	test('filter bar is visible on collection page', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('collection-filter-bar')).toBeVisible();
	});

	test('status filter chips are rendered', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('status-filter-all')).toBeVisible();
		await expect(page.getByTestId('status-filter-owned')).toBeVisible();
		await expect(page.getByTestId('status-filter-duplicate')).toBeVisible();
		await expect(page.getByTestId('status-filter-wanted')).toBeVisible();
	});

	test('sort direction toggle is interactive', async ({ page }) => {
		await page.goto('/collection');
		await openFilters(page);
		const toggle = page.getByTestId('sort-dir-toggle');
		await expect(toggle).toBeVisible();
		const textBefore = await toggle.textContent();
		await toggle.click();
		const textAfter = await toggle.textContent();
		expect(textBefore).not.toEqual(textAfter);
	});

	test.describe('Delayed collection responses', () => {
		test.use({ serviceWorkers: 'block' });
		test('keeps filters usable and shows the latest query while an older response is delayed', async ({
			page
		}) => {
			const response = await page.request.get('/api/v1/me/collection?per_page=50');
			expect(response.ok()).toBe(true);
			const original = await response.json();
			expect(original.data.length).toBeGreaterThan(0);
			if (process.env.PLAYWRIGHT_COLLECTION_TOTAL) {
				test.setTimeout(60_000);
				expect(original.total).toBe(Number(process.env.PLAYWRIGHT_COLLECTION_TOTAL));
			}
			const oldStarted = Promise.withResolvers<void>();
			const releaseOld = Promise.withResolvers<void>();
			const oldHandled = Promise.withResolvers<void>();
			let oldWasRequested = false;
			await page.route('**/api/v1/me/collection?**', async (route) => {
				const title = new URL(route.request().url()).searchParams.get('title');
				if (title !== 'Previous query' && title !== 'Latest query') {
					await route.continue();
					return;
				}
				if (title === 'Previous query') {
					oldWasRequested = true;
					oldStarted.resolve();
					await releaseOld.promise;
				}
				try {
					await route.fulfill({
						json: {
							...original,
							data: [{ ...original.data[0], title }],
							total: 1,
							page: 1,
							per_page: 50
						}
					});
				} finally {
					if (title === 'Previous query') oldHandled.resolve();
				}
			});
			try {
				await page.goto('/collection');
				await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden();
				await openFilters(page);
				const title = page.getByTestId('title-filter');
				await title.fill('Previous query');
				await oldStarted.promise;
				await expect(page.getByTestId('cover-grid-skeleton')).toBeVisible();
				await expect(title).toBeEnabled();
				await title.fill('Latest query');
				await expect(
					page.getByTestId('cover-card').filter({ hasText: 'Latest query' })
				).toBeVisible();
				releaseOld.resolve();
				await oldHandled.promise;
				await expect(
					page.getByTestId('cover-card').filter({ hasText: 'Latest query' })
				).toBeVisible();
				await expect(
					page.getByTestId('cover-card').filter({ hasText: 'Previous query' })
				).toHaveCount(0);
				await expect(page.getByTestId('collection-error')).toHaveCount(0);
				await expect(page).toHaveURL(/title=Latest\+query/);
			} finally {
				releaseOld.resolve();
				if (oldWasRequested) await oldHandled.promise;
			}
		});
	});

	test('combined metadata filters survive reload and can be reset', async ({ page }) => {
		await page.goto('/collection');
		await openFilters(page);

		await page.getByLabel('Serie').selectOption('maddrax');
		await page.getByTestId('issue-number-filter').fill('1');
		await page.getByTestId('condition-filter').selectOption('Z1');
		await page.getByTestId('title-filter').fill('Gott aus dem Eis');
		await page.getByTestId('author-filter').fill('Zybell');
		await page.getByLabel('Sortierung').selectOption('author');
		await page.getByTestId('sort-dir-toggle').click();

		await expect
			.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
			.toEqual({
				series_slug: 'maddrax',
				issue_number: '1',
				condition: 'Z1',
				title: 'Gott aus dem Eis',
				author: 'Zybell',
				sort: 'author',
				sort_dir: 'desc'
			});

		await page.reload();
		await openFilters(page);
		await expect(page.getByLabel('Serie')).toHaveValue('maddrax');
		await expect(page.getByTestId('issue-number-filter')).toHaveValue('1');
		await expect(page.getByTestId('condition-filter')).toHaveValue('Z1');
		await expect(page.getByTestId('title-filter')).toHaveValue('Gott aus dem Eis');
		await expect(page.getByTestId('author-filter')).toHaveValue('Zybell');
		await expect(page.getByLabel('Sortierung')).toHaveValue('author');
		await expect(page.getByTestId('sort-dir-toggle')).toHaveText('↓');

		await page.getByTestId('reset-filters').click();
		await expect(page).toHaveURL(/\/collection$/);
		await expect(page.getByTestId('issue-number-filter')).toHaveValue('');
		await expect(page.getByTestId('title-filter')).toHaveValue('');
		await expect(page.getByTestId('author-filter')).toHaveValue('');
	});

	test('typing with a pause keeps the text and adds one history entry', async ({ page }) => {
		await page.goto('/collection');
		await openFilters(page);
		const title = page.getByTestId('title-filter');

		await title.pressSequentially('Der ');
		await expect(page).toHaveURL(/title=Der$/);
		await page.waitForTimeout(500);
		await title.pressSequentially('Flug');

		await expect(page).toHaveURL(/title=Der\+Flug$/);
		await expect(title).toHaveValue('Der Flug');
		await page.goBack();
		await expect(page).toHaveURL(/\/collection$/);
		await expect(title).toHaveValue('');
	});

	for (const [width, height, title] of [
		[320, 568, 'Gott'],
		[375, 812, 'Gott'],
		[390, 844, 'KeinTreffer'],
		[667, 375, 'Gott']
	] as const) {
		test(`the filter bar leaves room for the covers at ${width} × ${height}`, async ({
			page,
			context
		}) => {
			await page.setViewportSize({ width, height });
			await page.goto(`/collection?series_slug=maddrax&title=${title}`);
			const bar = page.getByTestId('collection-filter-bar');
			await expect(bar).toBeVisible();
			await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden();
			await expect(page.getByTestId('metadata-filters')).toBeHidden();

			expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(120);
			const widths = await page.evaluate(() => {
				const { scrollWidth, clientWidth } = document.documentElement;
				return { scrollWidth, clientWidth };
			});
			expect(widths.scrollWidth).toBe(widths.clientWidth);
			const add = (await page.getByTestId('collection-fab').boundingBox())!;
			expect(Math.round(add.x + add.width)).toBeLessThanOrEqual(width - 16);

			await page.getByTestId('status-filter-owned').click();
			await expect(page).toHaveURL(/status=owned/);
			await expect(page.getByTestId('metadata-filters')).toBeHidden();

			// The line about the connection moves the bar down instead of covering the panel.
			await openFilters(page);
			await context.setOffline(true);
			await expect(page.getByTestId('offline-status')).toBeVisible();
			await expect
				.poll(async () => {
					const line = (await page.getByTestId('sync-status').boundingBox())!;
					return Math.round((await bar.boundingBox())!.y - line.y - line.height);
				})
				.toBeGreaterThanOrEqual(0);
			await page.getByTestId('close-filters').scrollIntoViewIfNeeded();
			expect(await isReachable(page.getByTestId('close-filters'))).toBe(true);
			await context.setOffline(false);
			await page.getByTestId('close-filters').click();
			await expect(page.getByTestId('metadata-filters')).toBeHidden();
		});
	}

	test('browser back restores the previous filter state', async ({ page }) => {
		await page.goto('/collection');
		await page.getByLabel('Serie').selectOption('maddrax');
		await expect(page).toHaveURL(/\/collection\?series_slug=maddrax$/);

		await page.getByTestId('status-filter-owned').click();
		await expect(page).toHaveURL(/series_slug=maddrax&status=owned/);

		await page.goBack();
		await expect(page).toHaveURL(/\/collection\?series_slug=maddrax$/);
		await expect(page.getByLabel('Serie')).toHaveValue('maddrax');
		await expect(page.getByTestId('status-filter-all')).toHaveAttribute('aria-checked', 'true');
	});
});

// ---------------------------------------------------------------------------
// Add issues to collection
// ---------------------------------------------------------------------------

test.describe('Add to Collection', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/collection/add');
	});

	test('add page shows series selection heading', async ({ page }) => {
		await expect(page.getByTestId('add-title')).toHaveText('Heft hinzufügen');
	});

	test('add page has correct document title', async ({ page }) => {
		await expect(page).toHaveTitle(/Serienraster.*LILLY/);
	});

	test('series cards are displayed after loading', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });
		await expect(page.getByTestId('series-card').filter({ hasText: 'Maddrax' })).toBeVisible();
	});

	test('selecting a series shows the four-state grid and updates heading', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(firstCard).toBeVisible();

		const seriesName = await firstCard.locator('h2').textContent();
		await firstCard.click();

		// Title should update to the series name
		await expect(page.getByTestId('add-title')).toHaveText(seriesName!.trim());
		// Back button should appear
		await expect(page.getByTestId('back-button')).toBeVisible();

		// Wait for grid loading
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		await expect(page.getByTestId('series-status-grid')).toBeVisible();
		await expect(page.getByTestId('series-status-cell').first()).toBeVisible();
		for (const status of ['owned', 'duplicate', 'wanted', 'missing']) {
			await expect(page.getByTestId(`legend-${status}`)).toBeVisible();
		}
	});

	test('back button returns to series selection', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('back-button')).toBeVisible();

		await page.getByTestId('back-button').click();
		await expect(page.getByTestId('add-title')).toHaveText('Heft hinzufügen');
	});

	test('grid remains free of horizontal page scrolling at phone, tablet and desktop widths', async ({
		page
	}) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });
		await page.getByTestId('series-card').filter({ hasText: 'Maddrax' }).click();
		await expect(page.getByTestId('series-status-grid')).toBeVisible();

		for (const width of [375, 768, 1280]) {
			await page.setViewportSize({ width, height: 800 });
			const horizontalOverflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(horizontalOverflow).toBeLessThanOrEqual(0);
		}
	});

	test('selecting a grid cell opens details without changing its status', async ({ page }) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCell = page.getByTestId('series-status-cell').first();
		await expect(firstCell).toBeVisible();
		const initialStatus = await firstCell.getAttribute('data-status');

		await firstCell.click();

		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
		await expect(firstCell).toHaveAttribute('data-status', initialStatus!);
		await expect(page.getByTestId('toast')).toHaveCount(0);
	});

	test('saving details updates the grid state without a reload and can be restored', async ({
		page
	}) => {
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCell = page.getByTestId('series-status-cell').first();
		await expect(firstCell).toBeVisible();
		const originalStatus = await firstCell.getAttribute('data-status');

		try {
			await firstCell.click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
			// Until the photos of an owned copy are known, saving would ask whether to delete them.
			if (originalStatus === 'owned' || originalStatus === 'duplicate')
				await expect(page.getByTestId('photo-dropzone')).toBeVisible();
			await page.getByTestId('status-wanted').click();
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 5000 });
			await expect(firstCell).toHaveAttribute('data-status', 'wanted');
			await expect(page.getByTestId('toast')).toHaveAttribute('role', 'status');
		} finally {
			await firstCell.click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();
			if (originalStatus === 'missing') {
				await deleteOpenCopy(page);
				await expect(firstCell).toHaveAttribute('data-status', 'missing');
			} else {
				await page.getByTestId(`status-${originalStatus}`).click();
				await page.getByTestId('save-button').click();
				await expect(firstCell).toHaveAttribute('data-status', originalStatus!);
			}
		}
	});
});

// ---------------------------------------------------------------------------
// Collection workflow: add → view in collection → open detail
// ---------------------------------------------------------------------------

test.describe('Collection End-to-End Workflow', () => {
	test('multiple copies of one issue can be added, edited and deleted independently', async ({
		page
	}) => {
		type SnapshotEntry = {
			id: number;
			issue_id: number;
			title: string;
			copy_number: number | null;
			condition_grade: string | null;
			status: 'owned' | 'duplicate' | 'wanted';
			notes: string | null;
		};

		const response = await page.request.get('/api/v1/me/collection?status=owned&per_page=100');
		expect(response.ok()).toBe(true);
		const original = ((await response.json()) as { data: SnapshotEntry[] }).data[0];
		if (!original) throw new Error('The E2E worker needs an owned collection entry');

		const cards = page.getByTestId('cover-card').filter({ hasText: original.title });
		const copy = (condition: string) => cards.filter({ hasText: condition });

		try {
			await page.goto('/collection');
			await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });
			// Creating another copy requires the cached catalogue references.
			await waitForOfflineData(page);
			await cards.first().click();
			// A series with one edition leaves nothing to choose.
			await expect(page.getByTestId('edition-select')).toHaveCount(0);
			await page.getByTestId('condition-chip-Z0').click();
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 5000 });

			await expect(copy('Z0')).toHaveCount(1);
			await copy('Z0').click();
			await page.getByTestId('add-copy-button').click();
			await page.getByTestId('condition-chip-Z4').click();
			await page.getByTestId('notes-textarea').fill('Nur am zweiten Exemplar');
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 5000 });

			await expect(cards).toHaveCount(2);
			await expect(copy('Z0')).toHaveCount(1);
			await expect(copy('Z4')).toHaveCount(1);

			await copy('Z4').click();
			await expect(page.getByTestId('notes-textarea')).toHaveValue('Nur am zweiten Exemplar');
			await page.getByTestId('condition-chip-Z3').click();
			await page.getByTestId('save-button').click();
			await expect(copy('Z0')).toHaveCount(1);
			await expect(copy('Z3')).toHaveCount(1);

			await copy('Z3').click();
			await deleteOpenCopy(page);
			await expect(copy('Z3')).toHaveCount(0);
			await expect(copy('Z0')).toHaveCount(1);
		} finally {
			const currentResponse = await page.request.get(
				`/api/v1/me/collection?issue_id=${original.issue_id}&per_page=100`
			);
			if (currentResponse.ok()) {
				const current = (await currentResponse.json()) as { data: SnapshotEntry[] };
				for (const entry of current.data) {
					if (entry.id !== original.id) {
						const deleted = await page.request.delete(`/api/v1/me/collection/${entry.id}`);
						expect(deleted.ok()).toBe(true);
					}
				}
			}
			const restored = await page.request.patch(`/api/v1/me/collection/${original.id}`, {
				data: {
					condition_grade: original.condition_grade,
					status: original.status,
					notes: original.notes ?? ''
				}
			});
			expect(restored.ok()).toBe(true);
		}
	});

	test('a double click stores a new copy once and opens no other issue', async ({ page }) => {
		await page.goto('/collection/add?series=maddrax');
		// Lies behind the sheet and its buttons, where a second click could open it.
		const missing = page.locator('[data-testid="series-status-cell"][data-status="missing"]');
		await expect(missing.first()).toBeVisible();
		const index = await missing
			.first()
			.evaluate((element) => [...element.parentElement!.children].indexOf(element));
		const cell = page.getByTestId('series-status-cell').nth(index);
		const number = (await cell.getAttribute('aria-label'))!.match(/Heft #(\d+)/)![1];
		const copies = async () => {
			const response = await page.request.get(
				`/api/v1/me/collection?series_slug=maddrax&issue_number=${number}&per_page=100`
			);
			expect(response.ok()).toBe(true);
			return ((await response.json()) as { data: { id: number }[] }).data;
		};
		expect(await copies()).toEqual([]);

		try {
			await cell.click();
			await page.getByTestId('save-button').dblclick();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
			await expect(page.getByTestId('toast')).toContainText('hinzugefügt');
			await expect(cell).toHaveAttribute('data-status', 'owned');
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden();
			await expect.poll(async () => (await copies()).length).toBe(1);
			await expectSyncState(page, 'synchronized');
			expect(await copies()).toHaveLength(1);
		} finally {
			for (const { id } of await copies()) {
				expect((await page.request.delete(`/api/v1/me/collection/${id}`)).ok()).toBe(true);
			}
		}
	});

	test('full workflow: add issue, see in collection, use filters', async ({ page }) => {
		// Step 1: Go to add page
		await page.goto('/collection/add');
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('series-card').filter({ hasText: 'Maddrax' });
		await expect(firstCard).toBeVisible();

		// Step 2: Select a series
		await firstCard.click();
		await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });

		const cells = page.getByTestId('series-status-cell');
		await expect(cells.first()).toBeVisible();

		// Step 3: Add the first issue
		const firstCell = cells.first();
		const wasInCollection = (await firstCell.getAttribute('data-status')) !== 'missing';

		if (!wasInCollection) {
			await firstCell.click();
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('toast')).toBeVisible({ timeout: 5000 });
			await expect(page.getByTestId('toast')).toContainText(/hinzugefügt/);
		}

		// Step 4: Navigate to collection overview
		await page.goto('/collection');
		await expect(page.getByTestId('collection-title')).toBeVisible();

		// Step 5: Filter bar should be present and usable
		const filterBar = page.getByTestId('collection-filter-bar');
		await expect(filterBar).toBeVisible();

		// Step 6: Click "Vorhanden" status filter
		await page.getByTestId('status-filter-owned').click();
		// Page should still be on collection
		await expect(page).toHaveURL(/\/collection/);
	});

	test('collection page shows cover cards when entries exist', async ({ page }) => {
		await page.goto('/collection');
		// Wait for loading to finish
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const coverCards = page.getByTestId('cover-card');
		await expect(coverCards.first()).toBeVisible();
	});

	test('clicking a cover card opens the detail sheet', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();

		// Detail sheet should slide in
		const sheet = page.getByTestId('issue-detail-sheet');
		await expect(sheet).toBeVisible({ timeout: 5000 });

		// Sheet should contain save button
		await expect(page.getByTestId('save-button')).toBeVisible();
	});

	test('detail sheet can be closed with a click beside it', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });

		// The empty margin around the content belongs to the sheet.
		const sheet = (await page.getByTestId('issue-detail-sheet').boundingBox())!;
		await page.mouse.click(sheet.x + 4, sheet.y + sheet.height / 2);
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible();

		await clickBesideSheet(page);
		await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 3000 });
	});

	test('detail sheet shows status radio buttons', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });

		await expect(page.getByTestId('status-owned')).toBeVisible();
		await expect(page.getByTestId('status-duplicate')).toBeVisible();
		await expect(page.getByTestId('status-wanted')).toBeVisible();
	});

	test('detail sheet has notes textarea', async ({ page }) => {
		await page.goto('/collection');
		await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });

		const firstCard = page.getByTestId('cover-card').first();
		await expect(firstCard).toBeVisible();

		await firstCard.click();
		await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });

		const textarea = page.getByTestId('notes-textarea');
		await expect(textarea).toBeVisible();
		await textarea.fill('E2E Test Notiz');
		await expect(textarea).toHaveValue('E2E Test Notiz');
	});

	test('dashboard progress follows owned, wanted and duplicate status changes', async ({
		page
	}) => {
		async function changeFirstEntryStatus(status: 'owned' | 'duplicate' | 'wanted') {
			await page.goto('/collection');
			await expect(page.getByTestId('cover-grid-skeleton')).toBeHidden({ timeout: 10000 });
			await page.getByTestId('cover-card').first().click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeVisible({ timeout: 5000 });
			await page.getByTestId(`status-${status}`).click();
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 5000 });
			await expectSyncState(page, 'synchronized');
		}

		try {
			await changeFirstEntryStatus('wanted');
			await page.goto('/');
			const wantedProgress = page.getByTestId('series-progress-bar').filter({ hasText: 'Maddrax' });
			await expect(wantedProgress).toContainText('1 Doppelte');
			const wantedBar = wantedProgress.getByRole('progressbar');
			const wantedLabel = await wantedBar.getAttribute('aria-label');
			const wantedTotalMatch = wantedLabel?.match(/1 von (\d+) Heften/);
			expect(wantedTotalMatch).not.toBeNull();
			const wantedExpectedPercent = 100 / Number(wantedTotalMatch![1]);
			expect(Number(await wantedBar.getAttribute('aria-valuenow'))).toBeCloseTo(
				wantedExpectedPercent,
				8
			);

			await changeFirstEntryStatus('duplicate');
			await page.goto('/');
			const duplicateProgress = page
				.getByTestId('series-progress-bar')
				.filter({ hasText: 'Maddrax' });
			await expect(duplicateProgress).toContainText('2 Doppelte');
			const duplicateBar = duplicateProgress.getByRole('progressbar');
			const progressLabel = await duplicateBar.getAttribute('aria-label');
			const totalMatch = progressLabel?.match(/2 von (\d+) Heften/);
			expect(totalMatch).not.toBeNull();
			const expectedPercent = 200 / Number(totalMatch![1]);
			await expect(duplicateProgress).toContainText(`2 von ${totalMatch![1]}`);
			expect(Number(await duplicateBar.getAttribute('aria-valuenow'))).toBeCloseTo(
				expectedPercent,
				8
			);
		} finally {
			await changeFirstEntryStatus('owned');
		}
	});

	test('empty collection does not show progress for unrelated active series', async ({ page }) => {
		type SnapshotEntry = {
			id: number;
			issue_id: number;
			copy_number: number | null;
			condition_grade: string | null;
			status: 'owned' | 'duplicate' | 'wanted';
			notes: string | null;
		};

		const collectionResponse = await page.request.get('/api/v1/me/collection?per_page=100');
		expect(collectionResponse.ok()).toBe(true);
		const snapshot = (await collectionResponse.json()) as { data: SnapshotEntry[] };
		expect(snapshot.data.length).toBeGreaterThan(0);

		const deletedEntries: SnapshotEntry[] = [];
		try {
			for (const entry of snapshot.data) {
				const deleteResponse = await page.request.delete(`/api/v1/me/collection/${entry.id}`);
				if (deleteResponse.ok()) deletedEntries.push(entry);
				expect(deleteResponse.ok()).toBe(true);
			}

			const statsResponse = await page.request.get('/api/v1/me/collection/stats');
			expect(statsResponse.ok()).toBe(true);
			const stats = (await statsResponse.json()) as {
				total_issues: number | null;
				overall_progress_percent: number | null;
				series_stats: unknown[];
			};
			expect(stats.total_issues).toBeNull();
			expect(stats.overall_progress_percent).toBeNull();
			expect(stats.series_stats).toEqual([]);

			await page.goto('/');
			await expect(page.getByTestId('empty-state')).toBeVisible();
			await expect(page.getByTestId('series-progress-section')).toHaveCount(0);
		} finally {
			for (const entry of deletedEntries) {
				const restoreResponse = await page.request.post('/api/v1/me/collection', {
					data: {
						issue_id: entry.issue_id,
						copy_number: entry.copy_number ?? 1,
						condition_grade: entry.condition_grade ?? 'Z1',
						status: entry.status,
						notes: entry.notes
					}
				});
				expect(restoreResponse.ok()).toBe(true);
			}
		}
	});
});

// ---------------------------------------------------------------------------
// Unauthenticated access
// ---------------------------------------------------------------------------

unauthenticatedTest.describe('Collection – Unauthenticated', () => {
	unauthenticatedTest('redirects to login when not authenticated', async ({ page }) => {
		await page.goto('/collection');
		await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
	});

	unauthenticatedTest('add page redirects to login when not authenticated', async ({ page }) => {
		await page.goto('/collection/add');
		await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
	});
});
