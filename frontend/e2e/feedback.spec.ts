import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { mailpitContext } from './mailpit';

const PUBLIC_PAGES = ['/', '/alpha', '/login', '/register', '/explore', '/privacy', '/imprint'];
const MEMBER_PAGES = ['/', '/collection', '/collection/add', '/trades', '/messages', '/profile'];
const ADMIN_PAGES = ['/admin/series', '/admin/import', '/admin/warnings'];

const trigger = (page: Page) => page.getByTestId('feedback-trigger');

/** Interactive elements that the trigger overlaps, although both are visible. */
function overlapping(page: Page): Promise<string[]> {
	return trigger(page).evaluate((button) => {
		const own = button.getBoundingClientRect();
		return [...document.querySelectorAll('a, button, input, select, textarea, summary')]
			.filter((element) => element !== button && element.checkVisibility())
			.filter((element) => {
				const { left, top, right, bottom } = element.getBoundingClientRect();
				return left < own.right && right > own.left && top < own.bottom && bottom > own.top;
			})
			.map((element) => element.outerHTML.slice(0, 120));
	});
}

async function expectClearTrigger(page: Page, path: string, member: boolean) {
	await page.goto(path);
	// The account loads after the page and brings the navigation that needs room too.
	if (member) await expect(page.getByTestId('main-navigation')).toBeVisible();
	if (!member) {
		await expect(page.getByRole('contentinfo').getByTestId('feedback-trigger')).toBeVisible();
		await trigger(page).evaluate((button) =>
			button.scrollIntoView({ block: 'center', behavior: 'instant' })
		);
	}
	await expect(trigger(page)).toBeInViewport({ ratio: 1 });
	await expect(trigger(page)).toHaveText('Feedback');
	const box = (await trigger(page).boundingBox())!;
	expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
	expect(await overlapping(page), path).toEqual([]);
	await expect(page.getByTestId('feedback-dialog')).toBeHidden();
}

for (const [name, viewport] of Object.entries({
	phone: { width: 320, height: 640 },
	tablet: { width: 820, height: 1180 },
	desktop: { width: 1280, height: 720 }
})) {
	test.describe(`Feedback on a ${name}`, () => {
		test.use({ viewport });

		test('is visible and clear of all controls on member and admin pages', async ({ page }) => {
			for (const path of [...MEMBER_PAGES, ...ADMIN_PAGES])
				await expectClearTrigger(page, path, true);
		});

		test('is visible and clear of all controls on public pages', async ({ page }) => {
			await page.context().clearCookies();
			for (const path of PUBLIC_PAGES) await expectClearTrigger(page, path, false);
		});
	});
}

test('keeps the page, its unsaved data and the focus', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.context().clearCookies();
	await page.goto('/register?from=secret');
	await page.getByLabel('Anzeigename').fill('Noch nicht gespeichert');
	await trigger(page).focus();
	await page.keyboard.press('Enter');
	const dialog = page.getByTestId('feedback-dialog');
	await expect(dialog).toBeVisible();
	await expect(page.getByTestId('feedback-message')).toBeFocused();
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.locator('html').evaluate((html, theme) => (html.dataset.theme = theme), colorScheme);
		// WebKit hands a changed colour down to nested elements over several frames.
		await expect(async () => {
			const { violations } = await new AxeBuilder({ page })
				.include('[data-testid="feedback-dialog"]')
				.analyze();
			expect(violations).toEqual([]);
		}).toPass({ timeout: 10_000 });
	}
	// The page behind the dialog is out of reach for the keyboard.
	for (let step = 0; step < 12; step += 1) {
		await page.keyboard.press('Tab');
		expect(
			await page.evaluate(
				() =>
					document.activeElement === document.body ||
					document.activeElement?.closest('dialog') !== null
			)
		).toBe(true);
	}
	await page.getByTestId('feedback-message').fill('Entwurf');
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(trigger(page)).toBeFocused();
	await expect(page.getByLabel('Anzeigename')).toHaveValue('Noch nicht gespeichert');
	await trigger(page).click();
	await expect(page.getByTestId('feedback-message')).toHaveValue('Entwurf');
});

test('reaches the current administrators and nobody else', async ({ page, playwright }) => {
	const mailpit = await mailpitContext(playwright);
	const marker = `Feedback ${randomUUID()}`;
	try {
		await page.goto('/collection?title=geheim');
		await trigger(page).click();
		await page.getByTestId('feedback-message').fill(marker);
		await page.getByTestId('feedback-category').selectOption('idea');
		const request = page.waitForRequest('**/api/v1/feedback');
		await page.getByTestId('feedback-submit').click();
		expect((await request).postDataJSON()).toMatchObject({ route: '/collection' });
		await expect(page.getByTestId('feedback-success')).toBeVisible();
		await expect(page).toHaveURL(/\/collection\?title=geheim$/);

		const me = (await (await page.request.get('/api/v1/auth/me')).json()) as { email: string };
		type Found = {
			messages: { ID: string; To: { Address: string }[]; Bcc: unknown[]; Subject: string }[];
		};
		const find = async () => {
			const response = await mailpit.get('/api/v1/search', { params: { query: `"${marker}"` } });
			return ((await response.json()) as Found).messages;
		};
		await expect
			.poll(async () => (await find()).some((mail) => mail.To[0].Address === me.email))
			.toBe(true);
		const mails = await find();
		const recipients = mails.map((mail) => {
			expect(mail.To).toHaveLength(1);
			expect(mail.Subject).toBe('LILLY-Feedback: Idee');
			return mail.To[0].Address;
		});
		expect(new Set(recipients).size).toBe(recipients.length);
		expect(recipients.filter((address) => address.startsWith('e2e-partner-'))).toEqual([]);
		const { Text } = (await (await mailpit.get(`/api/v1/message/${mails[0].ID}`)).json()) as {
			Text: string;
		};
		expect(Text).toContain('Bereich: /collection');
		expect(Text).toContain('Antwort: nicht gewünscht');
		expect(Text).not.toContain('geheim');
	} finally {
		await mailpit.dispose();
	}
});
