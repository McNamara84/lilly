import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

const MARKUP = '<img src=x onerror="document.title=\'injected\'"> <b>Spannend</b>';

test('members rate and comment on a novel and an admin removes a comment', async ({
	page,
	browser
}, testInfo) => {
	// One issue per worker, so that parallel projects do not change each other's average.
	const issues = (await (
		await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=20')
	).json()) as { data: { id: number; novels: { id: number }[] }[] };
	const issue = issues.data[testInfo.parallelIndex % issues.data.length];
	const issueId = issue.id;
	const novelId = issue.novels[0].id;
	const run = `${testInfo.project.name}-${testInfo.parallelIndex}-${Date.now()}`;

	const memberContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	const visitorContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		const login = await memberContext.request.post('/api/v1/auth/login', {
			data: {
				email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
				password: 'e2e-partner-password'
			}
		});
		expect(login.ok()).toBe(true);
		const member = await memberContext.newPage();
		await member.goto(`/issues/${issueId}`);

		await member.getByTestId('novel-star-2').click();
		await expect(member.getByText('Deine Bewertung: 2 von 5')).toBeVisible();
		await member.getByTestId('novel-star-4').click();
		await expect(member.getByText('Deine Bewertung: 4 von 5')).toBeVisible();
		await member.reload();
		await expect(member.getByTestId('novel-star-4')).toHaveAttribute('aria-pressed', 'true');

		await member.getByTestId('comment-input').fill(`${MARKUP} ${run}`);
		await member.getByTestId('publish-comment').click();
		const own = member.getByTestId('novel-comment').filter({ hasText: run });
		await expect(own.getByTestId('comment-content')).toHaveText(`${MARKUP} ${run}`);
		await expect(own.locator('img, b')).toHaveCount(0);
		await expect(member).not.toHaveTitle('injected');
		expect((await new AxeBuilder({ page: member }).analyze()).violations).toEqual([]);

		await own.getByTestId('edit-comment').click();
		await member.getByTestId('edit-comment-input').fill(`Überarbeitet ${run}`);
		await member.getByTestId('save-comment').click();
		await expect(own.getByTestId('comment-content')).toHaveText(`Überarbeitet ${run}`);
		await expect(own).toContainText('bearbeitet am');

		// The seeded partner has a private profile, so visitors see the text without a name.
		const visitor = await visitorContext.newPage();
		await visitor.goto(`/issues/${issueId}`);
		const publicComment = visitor.getByTestId('novel-comment').filter({ hasText: run });
		await expect(publicComment.getByTestId('comment-author')).toHaveText(
			'Mitglied mit privatem Profil'
		);
		await expect(visitor.getByTestId('novel-rating-summary')).toContainText('von 5 Sternen');
		await expect(visitor.getByTestId('comment-input')).toHaveCount(0);
		await expect(visitor.getByTestId('delete-comment')).toHaveCount(0);

		await expect(visitor.getByTestId('report-comment')).toHaveCount(0);
		await expect(own.getByTestId('report-comment')).toHaveCount(0);

		// The worker account is an administrator.
		await page.goto(`/issues/${issueId}`);
		const moderated = page.getByTestId('novel-comment').filter({ hasText: run });
		await expect(moderated.getByTestId('edit-comment')).toHaveCount(0);
		page.once('dialog', (dialog) => dialog.accept());
		await moderated.getByRole('button', { name: 'Als Admin entfernen' }).click();
		await expect(page.getByTestId('comment-message')).toHaveText('Kommentar gelöscht.');
		await expect(moderated).toHaveCount(0);

		await member.getByTestId('withdraw-novel-rating').click();
		await expect(member.getByText('Wie gefällt dir dieser Roman?')).toBeVisible();
	} finally {
		await memberContext.request.delete(`/api/v1/me/novel-ratings/${novelId}`);
		await memberContext.close();
		await visitorContext.close();
	}
});

test('a member reports a comment and an admin removes it from the list', async ({
	page,
	browser
}, testInfo) => {
	const issues = (await (
		await page.request.get('/api/v1/series/maddrax/issues?page=2&per_page=20')
	).json()) as { data: { id: number; novels: { id: number }[] }[] };
	const issue = issues.data[testInfo.parallelIndex % issues.data.length];
	const issueId = issue.id;
	const novelId = issue.novels[0].id;
	const run = `report-${testInfo.project.name}-${testInfo.parallelIndex}-${Date.now()}`;
	const created = await page.request.post(`/api/v1/novels/${novelId}/comments`, {
		data: { content: run, client_comment_id: crypto.randomUUID() }
	});
	await expect(created).toBeOK();
	const commentId = ((await created.json()) as { id: number }).id;

	const memberContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
	try {
		const login = await memberContext.request.post('/api/v1/auth/login', {
			data: {
				email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
				password: 'e2e-partner-password'
			}
		});
		expect(login.ok()).toBe(true);
		const member = await memberContext.newPage();
		await member.setViewportSize({ width: 360, height: 640 });
		await member.goto(`/issues/${issueId}`);
		const comment = member.getByTestId('novel-comment').filter({ hasText: run });

		// The whole dialog works with the keyboard.
		await comment.getByTestId('report-comment').focus();
		await member.keyboard.press('Enter');
		const dialog = member.getByRole('dialog', { name: 'Kommentar melden' });
		await expect(dialog).toBeVisible();
		await member.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(comment.getByTestId('report-comment')).toBeFocused();
		await member.keyboard.press('Enter');
		await dialog.getByTestId('report-submit').click();
		await expect(dialog.getByTestId('report-reason-error')).toBeVisible();
		await dialog.getByLabel('Werbung oder Spam').check();
		await dialog.getByTestId('report-note').fill(`<b>Hinweis</b> ${run}`);
		expect((await new AxeBuilder({ page: member }).analyze()).violations).toEqual([]);
		expect(
			await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth),
			'The dialog must not scroll sideways'
		).toBe(true);
		await dialog.getByTestId('report-submit').click();
		await expect(dialog.getByTestId('report-done')).toBeVisible();
		await dialog.getByTestId('report-close').click();
		await expect(comment.getByTestId('comment-reported')).toBeVisible();
		// Reported comments stay visible until an admin decides.
		await expect(comment.getByTestId('comment-content')).toHaveText(run);
		expect((await memberContext.request.get('/api/v1/admin/reports')).status()).toBe(403);

		await page.setViewportSize({ width: 360, height: 740 });
		await page.goto('/admin/reports');
		await expect(page.getByTestId('admin-nav-reports')).toHaveText(/Meldungen \(\d+\)/);
		const entry = page.getByTestId('reported-entry').filter({ hasText: run });
		await expect(entry.getByTestId('reported-text')).toHaveText(run);
		await expect(entry.getByTestId('report-note-text')).toHaveText(`<b>Hinweis</b> ${run}`);
		await expect(entry).toContainText('Werbung oder Spam');
		expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
			'The page must not scroll sideways'
		).toBe(true);
		page.once('dialog', (confirmation) => confirmation.accept());
		await entry.getByTestId('remove-content').click();
		await expect(page.getByTestId('decision-message')).toContainText('Der Inhalt wurde entfernt');
		await expect(entry).toHaveCount(0);
		await member.reload();
		await expect(comment).toHaveCount(0);
	} finally {
		await page.request.delete(`/api/v1/me/novel-comments/${commentId}`);
		await memberContext.close();
	}
});
