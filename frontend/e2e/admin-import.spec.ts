import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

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
			await expect(page.getByTestId('cover-edition-note')).toHaveText('Cover der 1. Auflage');

			await page.goto('/admin/series');
			const row = page
				.getByTestId('edition-row')
				.filter({ has: page.getByRole('button', { name: /E2E Fixture Series, 2\. Auflage/ }) });
			await row.getByRole('button').click();
			await expect(row).toHaveCount(0);
			expect((await page.request.get(`/api/v1/issues/${reprint}`)).status()).toBe(404);
			expect((await page.request.get(`/api/v1/issues/${mainIssue.id}`)).ok()).toBe(true);
		} finally {
			await hide(page, '/editions/2');
			await hide(page, '');
		}
	});
});
