import AxeBuilder from '@axe-core/playwright';
import { expect, unauthenticatedTest as test } from './fixtures';

test('the public home, alpha limits and signup are connected', async ({ page }) => {
	await page.goto('/');
	const main = page.getByRole('main');
	await expect(main.getByRole('heading', { level: 1 })).toHaveText(
		'Heftromane sammeln und tauschen.'
	);
	await expect(main).toContainText(
		'nur die Hauptserien von Geisterjäger John Sinclair und Maddrax sammeln und tauschen'
	);
	await expect(main).toContainText('Spin-offs und Miniserien sind noch nicht dabei.');
	await expect(main.getByTestId('series-card')).toHaveCount(2);
	await expect(main.getByRole('link', { name: /Maddrax, Heft 1/ })).toHaveAttribute(
		'href',
		/^\/issues\/\d+$/
	);
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
	await main.getByRole('link', { name: 'Mehr zur Alpha' }).click();
	await expect(page).toHaveURL('/alpha');
	await expect(main).toContainText('v1.0.0a');
	const feedback = main.getByRole('button', { name: 'Feedback geben' });
	await feedback.click();
	await expect(page.getByTestId('feedback-message')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(feedback).toBeFocused();
	await main.getByRole('link', { name: 'Alpha ausprobieren' }).click();
	await expect(page.getByTestId('register-form')).toBeVisible();
});

test('both cover pictures open the advertised first issue', async ({ page }) => {
	for (const series of ['Geisterjäger John Sinclair', 'Maddrax']) {
		await page.goto('/');
		const cover = page
			.getByTestId('public-home')
			.getByRole('link', { name: new RegExp(series + ', Heft 1') });
		await cover.click();
		await expect(page.getByTestId('issue-detail-number')).toContainText(series);
		await expect(page.getByTestId('issue-detail-number')).toContainText('Heft #1');
	}
});

test('the phone menu closes on navigation and returns focus after feedback', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 720 });
	await page.goto('/');
	await expect(page.getByRole('link', { name: /Maddrax, Heft 1/ })).toBeVisible();
	const button = page.getByRole('button', { name: 'Menü öffnen' });
	await button.click();
	const menu = page.getByRole('dialog', { name: 'Menü' });
	await menu.getByRole('button', { name: 'Feedback geben' }).click();
	await expect(menu).toBeHidden();
	await expect(page.getByTestId('feedback-message')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(button).toBeFocused();
	await button.click();
	await menu.getByRole('link', { name: 'Serien' }).click();
	await expect(menu).toBeHidden();
	await expect(page).toHaveURL('/series');
});

test('the example is separate from the public directory and links to real issues', async ({
	page
}) => {
	await page.goto('/explore?q=niemand-7af49');
	const main = page.getByRole('main');
	await main.getByRole('link', { name: 'Beispielsammlung ansehen' }).click();
	await expect(main).toContainText('fiktive Sammlerin');
	await main.getByRole('link', { name: 'Sammlung ansehen', exact: true }).click();
	await expect(main.locator('a[href^="/issues/"]')).toHaveCount(6);
	await main.getByRole('link', { name: 'Tauschliste ansehen' }).click();
	const offers = main.locator('a[href^="/issues/"]');
	await expect(offers).toHaveCount(2);
	await offers.first().click();
	await expect(page.getByTestId('issue-detail-header')).toBeVisible();
	const path = new URL(page.url()).pathname;
	await main.getByRole('link', { name: 'Konto erstellen' }).click();
	await expect(page).toHaveURL('/register?return_to=' + encodeURIComponent(path));
});

test('privacy section links leave the heading below the sticky navigation', async ({ page }) => {
	await page.goto('/privacy');
	await page
		.getByRole('navigation', { name: 'Inhalt' })
		.getByRole('link', { name: '8. Ihre Rechte' })
		.click();
	const section = page.locator('#abschnitt-8');
	await expect(section.getByRole('heading')).toBeInViewport();
	await expect
		.poll(async () => (await section.boundingBox())!.y)
		.toBeGreaterThanOrEqual((await page.getByRole('banner').boundingBox())!.height);
	await section.getByRole('link', { name: /Zum Inhaltsverzeichnis/ }).click();
	await expect(page.getByRole('heading', { name: 'Inhalt' })).toBeInViewport();
});
