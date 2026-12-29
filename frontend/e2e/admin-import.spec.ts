import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Page } from '@playwright/test';
import type { CollectionEntry } from '../src/lib/api/collection';
import { confirmQuestion, expectSheetClosed, openFilters } from './collection-helpers';
import { expect, test } from './fixtures';
import { cancelOpenTrade } from './trade-helpers';

async function startFixtureImport(page: Page) {
	await page.goto('/admin/import');
	const select = page.getByTestId('adapter-select');
	await expect(select.locator('option[value="e2e-fixture"]')).toHaveCount(1);
	await select.selectOption('e2e-fixture');

	const startButton = page.getByTestId('start-import-button');
	await expect(startButton).toBeEnabled();
	await startButton.click();
	await expect(page).toHaveURL(/\/admin\/import\/\d+/, { timeout: 15000 });
}

async function finishFixtureImport(page: Page) {
	await startFixtureImport(page);
	await expect(page.getByTestId('job-status')).toHaveText(/^(completed|completed_with_errors)$/, {
		timeout: 30000
	});
	await expect(page.getByTestId('review-section')).toBeVisible();
}

async function hide(page: Page, path: string) {
	const response = await page.request.post(
		`/api/v1/admin/series/e2e-fixture-series${path}/deactivate`
	);
	// Nothing exists before the first import.
	expect([200, 404]).toContain(response.status());
}

type PublicIssue = {
	id: number;
	issue_number: number;
	title: string;
	authors: string[];
	cover_local_path: string | null;
	editions?: Array<{ issue_id: number; edition: { name: string } }>;
};

async function publicIssues(page: Page) {
	const response = await page.request.get('/api/v1/series/e2e-fixture-series/issues');
	expect(response.ok()).toBe(true);
	return (await response.json()) as { data: PublicIssue[]; total: number };
}

test.describe('Admin Import Flow', () => {
	test.describe.configure({ mode: 'serial' });

	test('import page shows available adapters', async ({ page }) => {
		await page.goto('/admin/import');

		await expect(page.getByTestId('admin-import-title')).toBeVisible();
		await expect(page.getByTestId('start-import-section')).toBeVisible();

		const select = page.getByTestId('adapter-select');
		await expect(select).toBeVisible();
		await expect(select.locator('option[value="e2e-fixture"]')).toHaveCount(1);
	});

	test('start import creates job and shows progress', async ({ page }) => {
		await startFixtureImport(page);

		await expect(page.getByTestId('import-title')).toBeVisible();
		await expect(page.getByTestId('progress-section')).toBeVisible();

		const status = page.getByTestId('job-status');
		await expect(status).toBeVisible();
		const statusText = await status.textContent();
		expect(['pending', 'running', 'completed', 'completed_with_errors']).toContain(
			statusText?.trim()
		);
	});

	test('import detail page shows progress count', async ({ page }) => {
		await startFixtureImport(page);

		const progressCount = page.getByTestId('progress-count');
		await expect(progressCount).toBeVisible({ timeout: 15000 });
		await expect(progressCount).toHaveText(/\d+\s*\/\s*\d+\s*bearbeitet/);
	});

	test('back link navigates to import overview', async ({ page }) => {
		await startFixtureImport(page);

		await page.getByTestId('back-link').click();
		await expect(page).toHaveURL(/\/admin\/import$/);
	});

	test('import history shows the newly created import', async ({ page }) => {
		await startFixtureImport(page);
		await page.goto('/admin/import');

		await expect(page.getByTestId('import-history-section')).toBeVisible();
		await expect(page.getByTestId('history-row').first()).toBeVisible();
	});

	test('imports, reviews, activates and publishes the fixture series', async ({ page }) => {
		await hide(page, '');

		try {
			await finishFixtureImport(page);
			await page.getByTestId('review-filters').getByLabel('Auflage').selectOption('1. Auflage');
			await page.getByRole('button', { name: 'Anwenden' }).click();
			await expect(page.getByTestId('issue-row')).toHaveCount(4);
			const firstRow = page.getByTestId('issue-row').first();
			await expect(firstRow).toContainText('Deterministic E2E Issue');
			await expect(firstRow).toContainText('LILLY Test Suite');
			const reviewCover = firstRow.locator('img');
			await expect(reviewCover).toBeVisible();
			await expect(reviewCover).toHaveAttribute(
				'src',
				/\/media\/covers\/series-\d+\/1-e2e0{37}\.png$/
			);

			const activateButton = page.getByTestId('activate-series-button');
			await expect(activateButton).toBeEnabled();
			await activateButton.click();

			await expect(page.getByTestId('series-active-message')).toHaveText(
				'Serie ist veröffentlicht.'
			);

			const publicSeriesResponse = await page.request.get('/api/v1/series');
			expect(publicSeriesResponse.ok()).toBe(true);
			const publicSeries = (await publicSeriesResponse.json()) as Array<{
				slug: string;
				active: boolean;
			}>;
			expect(publicSeries).toContainEqual(
				expect.objectContaining({ slug: 'e2e-fixture-series', active: true })
			);

			const { data: issues, total } = await publicIssues(page);
			expect(total).toBe(4);
			expect(issues[0]).toEqual(
				expect.objectContaining({
					issue_number: 1,
					title: 'Deterministic E2E Issue',
					authors: ['LILLY Test Suite'],
					cover_local_path: expect.stringMatching(/\/media\/covers\/series-\d+\/1-e2e0{37}\.png$/)
				})
			);

			await page.goto(`/issues/${issues[0].id}`);
			const publicCover = page.getByTestId('issue-detail-cover');
			await expect(publicCover).toBeVisible();
			await expect(publicCover).toHaveAttribute('src', issues[0].cover_local_path!);
		} finally {
			await hide(page, '');
		}
	});

	test('releases and hides a further edition on its own', async ({ page }) => {
		await hide(page, '/editions/2');
		await hide(page, '');

		try {
			await finishFixtureImport(page);
			const editions = page.getByTestId('edition-review');
			await expect(editions).toHaveCount(2);
			const second = editions.filter({ hasText: '2. Auflage' });
			const release = page.getByRole('button', { name: '2. Auflage freigeben' });
			await expect(second).toContainText('Erkennungsmerkmal: grüner Rand');
			await expect(release).toBeDisabled();

			await page.getByTestId('activate-series-button').click();
			await expect(page.getByTestId('series-active-message')).toBeVisible();
			const [mainIssue] = (await publicIssues(page)).data;
			await expect(release).toBeEnabled();
			await release.click();
			await expect(second.getByTestId('edition-active-message')).toHaveText(
				'Auflage ist veröffentlicht.'
			);
			await expect(page.getByRole('button', { name: '3. Auflage freigeben' })).toBeEnabled();

			await page.getByTestId('review-filters').getByLabel('Auflage').selectOption('2. Auflage');
			await page.getByRole('button', { name: 'Anwenden' }).click();
			await expect(page.getByTestId('issue-row')).toHaveCount(4);
			await expect(page.getByTestId('issue-row').last()).toContainText('4/5');
			const results = await new AxeBuilder({ page })
				.include('[data-testid="further-editions"]')
				.analyze();
			expect(results.violations).toEqual([]);

			const response = await page.request.get(`/api/v1/issues/${mainIssue.id}`);
			const { editions: known } = (await response.json()) as PublicIssue;
			expect(known?.map(({ edition }) => edition.name)).toEqual(['1. Auflage', '2. Auflage']);
			const reprint = known![1].issue_id;
			await page.goto(`/issues/${reprint}`);
			await expect(page.getByTestId('issue-detail-number')).toHaveText('Heft #2 · 2. Auflage');
			await expect(page.getByTestId('issue-detail-cover')).toHaveAttribute(
				'src',
				mainIssue.cover_local_path!
			);
			await expect(page.getByTestId('cover-edition-note')).toHaveText('Cover: 1. Auflage');

			// The first edition lacks this novel, so its cover comes from an earlier publication.
			const reprints = await page.request.get(
				'/api/v1/series/e2e-fixture-series/issues?edition=2&per_page=1'
			);
			const [fromElsewhere] = ((await reprints.json()) as { data: PublicIssue[] }).data;
			await page.goto(`/issues/${fromElsewhere.id}`);
			await expect(page.getByTestId('issue-detail-cover')).toHaveAttribute(
				'src',
				/\/novel-1-[0-9a-f]{40}\.png$/
			);
			await expect(page.getByTestId('cover-edition-note')).toHaveText('Cover: E2E Magazin 7');

			await page.goto('/admin/series');
			const row = page
				.getByTestId('edition-row')
				.filter({ has: page.getByRole('button', { name: /E2E Fixture Series, 2\. Auflage/ }) });
			await row.getByRole('button').click();
			await confirmQuestion(page, /deaktivieren\?$/);
			await expect(row).toHaveCount(0);
			expect((await page.request.get(`/api/v1/issues/${reprint}`)).status()).toBe(404);
			expect((await page.request.get(`/api/v1/issues/${mainIssue.id}`)).ok()).toBe(true);
		} finally {
			await hide(page, '/editions/2');
			await hide(page, '');
		}
	});

	test.describe('collecting by edition', () => {
		const SERIES = 'e2e-fixture-series';

		async function publishAllEditions(page: Page) {
			await finishFixtureImport(page);
			const jobId = /\/import\/(\d+)/.exec(page.url())![1];
			for (const path of ['', '/editions/2', '/editions/3']) {
				const response = await page.request.post(`/api/v1/admin/import/${jobId}${path}/activate`, {
					data: {}
				});
				expect(response.ok(), await response.text()).toBe(true);
			}
		}

		async function clearCollection(request: APIRequestContext) {
			const response = await request.get(
				`/api/v1/me/collection?series_slug=${SERIES}&per_page=100`
			);
			expect(response.ok(), await response.text()).toBe(true);
			for (const { id } of ((await response.json()) as { data: CollectionEntry[] }).data) {
				expect((await request.delete(`/api/v1/me/collection/${id}`)).ok()).toBe(true);
			}
		}

		async function hideAllEditions(page: Page) {
			for (const path of ['/editions/2', '/editions/3', '']) await hide(page, path);
		}

		async function expectUsable(page: Page) {
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow, 'The page must not scroll sideways').toBeLessThanOrEqual(0);
		}

		const cell = (page: Page, number: string) =>
			page.getByRole('button', { name: new RegExp(`^Heft #${number} `) });
		const edition = (page: Page, name: string) =>
			page.getByTestId('edition-switch').getByRole('link', { name });

		test('records, misses, wants and trades copies by edition', async ({
			page,
			playwright
		}, testInfo) => {
			test.setTimeout(120_000);
			const partnerName = `E2E Partner ${testInfo.parallelIndex}`;
			const partner = await playwright.request.newContext({
				baseURL: testInfo.project.use.baseURL
			});
			let openTrade: number | null = null;
			await hideAllEditions(page);

			try {
				const login = await partner.post('/api/v1/auth/login', {
					data: {
						email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
						password: 'e2e-partner-password'
					}
				});
				await expect(login).toBeOK();
				await publishAllEditions(page);
				await clearCollection(page.request);
				await clearCollection(partner);

				await test.step('record a copy after switching with the keyboard', async () => {
					await page.goto('/collection/add');
					await page.getByTestId('series-card').filter({ hasText: 'E2E Fixture' }).click();
					await expect(page).toHaveURL(new RegExp(`/collection/add\\?series=${SERIES}$`));
					await expect(page.getByTestId('series-status-cell')).toHaveCount(4);
					await expect(edition(page, '1. Auflage')).toHaveAttribute('aria-current', 'true');

					// WebKit does not reach links with Tab unless the user chooses so.
					await edition(page, '2. Auflage').focus();
					await page.keyboard.press('Enter');
					await expect(page).toHaveURL(/&edition=2$/);
					await expect(edition(page, '2. Auflage')).toHaveAttribute('aria-current', 'true');
					await expect(edition(page, '2. Auflage')).toBeFocused();
					await expect(cell(page, '4/5')).toBeVisible();

					await cell(page, '2').click();
					await expect(page.getByTestId('edition-select')).toContainText('2. Auflage, Band 2');
					await page.getByTestId('status-duplicate').click();
					await page.getByTestId('save-button').click();
					await expect(cell(page, '2')).toHaveAttribute('data-status', 'duplicate');
					await expectSheetClosed(page);
				});

				await test.step('keep the edition after a reload and going back', async () => {
					await page.reload();
					await expect(cell(page, '2')).toHaveAttribute('data-status', 'duplicate');
					await expectUsable(page);

					await page.goBack();
					await expect(cell(page, '1')).toHaveAttribute('data-status', 'other_edition');
					await expect(cell(page, '1')).toHaveAccessibleName(
						/ A: .* Status: Nur in anderer oder unbekannter Auflage\./
					);
					await expect(cell(page, '2')).toHaveAttribute('data-status', 'missing');
					await expectUsable(page);
				});

				await test.step('limit missing issues to one edition', async () => {
					await page.goto(`/collection?series_slug=${SERIES}&status=missing`);
					const cards = page.getByTestId('cover-card');
					await expect(cards).toHaveCount(3);
					await expect(cards.first()).toContainText('1. Auflage');
					await openFilters(page);
					await page.getByTestId('edition-filter').selectOption('2. Auflage');
					await expect(page).toHaveURL(/edition=2/);
					await expect(cards.first()).toContainText('2. Auflage');
					await expect(cards).toContainText(['#1', '#3', '#4/5']);
					await expectUsable(page);
				});

				await test.step('want a novel in any edition', async () => {
					await page.setViewportSize({ width: 390, height: 844 });
					await page.goto('/trades/wanted/add');
					await page.getByTestId('series-select').selectOption(SERIES);
					await edition(page, '2. Auflage').click();
					const candidates = page.getByTestId('candidate-item');
					await expect(candidates).toHaveCount(3);
					await expect(candidates.last()).toContainText('2. Auflage · #4/5');
					await expectUsable(page);

					await edition(page, 'Jede Auflage').click();
					await expect(page.getByTestId('edition-hint')).toContainText('jede Auflage');
					await candidates.filter({ hasText: '#3' }).getByRole('checkbox').check();
					await page.getByTestId('add-selection').click();
					await expect(candidates.filter({ hasText: 'Bereits auf der Wunschliste' })).toHaveCount(
						1
					);

					await page.goto('/trades/wanted');
					await expect(
						page.getByTestId('wanted-card').filter({ hasText: 'E2E Fixture Series #3' })
					).toContainText('Jede Auflage (Nr. der 1. Auflage)');
				});

				await test.step('trade across editions', async () => {
					const { data: main } = await publicIssues(page);
					const response = await page.request.get(`/api/v1/series/${SERIES}/issues?edition=2`);
					const { data: second } = (await response.json()) as { data: PublicIssue[] };
					for (const data of [
						{ issue_id: second[3].id, status: 'duplicate', condition_grade: 'Z1' },
						{ issue_id: main[0].id, status: 'wanted', edition_specified: false }
					]) {
						await expect(await partner.post('/api/v1/me/collection', { data })).toBeOK();
					}

					const match = page.getByTestId('trade-match-card').filter({ hasText: partnerName });
					const received = match.getByRole('checkbox', { name: /E2E Fixture Series #4\/5/ });
					await expect(async () => {
						await page.goto('/trades');
						await expect(received).toBeVisible({ timeout: 2000 });
					}).toPass({ timeout: 20_000 });
					// The seeded items of this pair belong to other tests.
					for (const other of await match.getByRole('checkbox', { name: /Maddrax/ }).all()) {
						await other.uncheck();
					}
					await expect(match).toContainText('2. Auflage');
					await match.getByRole('button', { name: 'Tausch vorschlagen' }).click();
					await page.getByRole('link', { name: 'Details und Nachrichten' }).click();
					await expect(page).toHaveURL(/\/trades\/\d+$/);
					openTrade = Number(page.url().split('/').at(-1));
					await expectUsable(page);

					await expect(await partner.post(`/api/v1/me/trades/${openTrade}/accept`)).toBeOK();
					await page.reload();
					await page.getByRole('button', { name: 'Tausch als erhalten bestätigen' }).click();
					await confirmQuestion(page, 'Erhalt bestätigen?');
					await expect(page.getByTestId('completion-waiting')).toBeVisible();
					await expect(await partner.post(`/api/v1/me/trades/${openTrade}/complete`)).toBeOK();
					openTrade = null;
				});

				await test.step('see the received copy and the progress', async () => {
					await page.goto(`/collection/add?series=${SERIES}&edition=2`);
					await expect(cell(page, '4/5')).toHaveAttribute('data-status', 'owned');
					await expect(cell(page, '2')).toHaveAttribute('data-status', 'missing');
					await expect(page.getByTestId('edition-progress')).toContainText(
						'1 von 4 Heften der 2. Auflage vorhanden'
					);
					await expectUsable(page);

					await page.goto('/');
					const progress = page.getByTestId('edition-progress-list');
					await expect(progress).toContainText('2. Auflage');
					await expect(progress).toContainText('1 von 4');
					await expectUsable(page);
				});
			} finally {
				if (openTrade !== null) {
					await cancelOpenTrade(page.request, openTrade);
				}
				await clearCollection(page.request);
				await clearCollection(partner);
				await partner.dispose();
				await hideAllEditions(page);
			}
		});

		test('finds the other editions of a novel and explains missing ones', async ({ page }) => {
			test.setTimeout(60_000);
			await hideAllEditions(page);

			try {
				await publishAllEditions(page);
				await page.setViewportSize({ width: 390, height: 844 });
				await page.goto(`/series/${SERIES}`);
				await expect(page.getByTestId('issue-card')).toHaveCount(4);
				await edition(page, '3. Auflage').click();
				await expect(page).toHaveURL(/\?edition=3$/);
				await expect(page.getByTestId('issue-card')).toHaveCount(2);
				await expect(page.getByTestId('issue-card').first()).toContainText('Nr. 1 · 3. Auflage');
				await expectUsable(page);
				await page.goBack();
				await expect(page.getByTestId('issue-card')).toHaveCount(4);

				await page.goto(`/series/${SERIES}?edition=unknown`);
				await expect(page.getByTestId('edition-unknown')).toContainText('nicht verfügbar');
				await page.getByRole('link', { name: '1. Auflage anzeigen' }).click();
				await expect(page.getByTestId('issue-card')).toHaveCount(4);
				await page.goto(`/collection?series_slug=${SERIES}&edition=unknown`);
				await expect(page.getByTestId('edition-unknown')).toContainText('nicht verfügbar');
				await expect(page.getByTestId('collection-error')).toHaveCount(0);

				const [first] = (await publicIssues(page)).data;
				await page.goto(`/issues/${first.id}`);
				const others = page.getByRole('region', { name: 'Auch erschienen als' });
				await expect(others.getByRole('link')).toHaveText([
					'2. Auflage, Band 2',
					'3. Auflage, Band 1'
				]);
				await expect(others).toContainText('grüner Rand');
				await expectUsable(page);
				await others.getByRole('link', { name: '3. Auflage, Band 1' }).click();
				await expect(page.getByTestId('issue-detail-number')).toHaveText('Heft #1 · 3. Auflage');
			} finally {
				await hideAllEditions(page);
			}
		});

		test('switches editions and lists missing issues offline', async ({
			page,
			context,
			browserName
		}) => {
			test.skip(browserName === 'webkit', 'Playwright WebKit cannot navigate offline');
			test.setTimeout(60_000);
			await hideAllEditions(page);

			try {
				await publishAllEditions(page);
				await clearCollection(page.request);
				// Visit the routes once under the service worker, so that their code is stored.
				await page.goto(`/collection/add?series=${SERIES}`);
				await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
				await page.reload();
				await expect(page.getByTestId('series-status-cell')).toHaveCount(4);
				await page.goto('/collection');
				await expect
					.poll(() =>
						page.evaluate(
							(slug) =>
								new Promise<number>((resolve, reject) => {
									const open = indexedDB.open('lilly-offline');
									open.onerror = () => reject(open.error);
									open.onsuccess = () => {
										const all = open.result.transaction('series').objectStore('series').getAll();
										all.onsuccess = () => {
											open.result.close();
											const stored = all.result.find((series) => series.slug === slug);
											resolve(stored?.active_editions?.length ?? 0);
										};
									};
								}),
							SERIES
						)
					)
					.toBe(3);

				await context.setOffline(true);
				await page.goto(`/collection/add?series=${SERIES}&edition=2`);
				await expect(page.getByTestId('offline-status')).toContainText('Offline');
				await expect(cell(page, '4/5')).toBeVisible();
				await cell(page, '2').click();
				await page.getByTestId('save-button').click();
				await expect(cell(page, '2')).toHaveAttribute('data-status', 'owned');
				await edition(page, '1. Auflage').click();
				await expect(cell(page, '1')).toHaveAttribute('data-status', 'other_edition');

				await page.goto(`/collection?series_slug=${SERIES}&status=missing&edition=2`);
				await expect(page.getByTestId('cover-card')).toContainText(['#1', '#3', '#4/5']);
				await openFilters(page);
				await page.getByTestId('edition-filter').selectOption('Alle Auflagen');
				await expect(page.getByTestId('cover-card').first()).toContainText('#2');
				await expect(page.getByTestId('cover-card')).toHaveCount(3);

				await context.setOffline(false);
				await expect(page.getByTestId('offline-status')).toContainText('Synchronisiert', {
					timeout: 15_000
				});
			} finally {
				await context.setOffline(false);
				await clearCollection(page.request);
				await hideAllEditions(page);
			}
		});
	});
});
