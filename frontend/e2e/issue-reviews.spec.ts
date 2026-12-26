import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

const MARKUP = '<img src=x onerror="document.title=\'injected\'"> <b>Spannend</b>';

test('members rate and comment on an issue and an admin removes a comment', async ({
	page,
	browser
}, testInfo) => {
	// One issue per worker, so that parallel projects do not change each other's average.
	const issues = (await (
		await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=20')
	).json()) as { data: { id: number }[] };
	const issueId = issues.data[testInfo.parallelIndex % issues.data.length].id;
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

		await member.getByTestId('issue-star-2').click();
		await expect(member.getByText('Deine Bewertung: 2 von 5')).toBeVisible();
		await member.getByTestId('issue-star-4').click();
		await expect(member.getByText('Deine Bewertung: 4 von 5')).toBeVisible();
		await member.reload();
		await expect(member.getByTestId('issue-star-4')).toHaveAttribute('aria-pressed', 'true');

		await member.getByTestId('comment-input').fill(`${MARKUP} ${run}`);
		await member.getByTestId('publish-comment').click();
		const own = member.getByTestId('issue-comment').filter({ hasText: run });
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
		const publicComment = visitor.getByTestId('issue-comment').filter({ hasText: run });
		await expect(publicComment.getByTestId('comment-author')).toHaveText(
			'Mitglied mit privatem Profil'
		);
		await expect(visitor.getByTestId('issue-rating-summary')).toContainText('von 5 Sternen');
		await expect(visitor.getByTestId('comment-input')).toHaveCount(0);
		await expect(visitor.getByTestId('delete-comment')).toHaveCount(0);

		// The worker account is an administrator.
		await page.goto(`/issues/${issueId}`);
		const moderated = page.getByTestId('issue-comment').filter({ hasText: run });
		await expect(moderated.getByTestId('edit-comment')).toHaveCount(0);
		page.once('dialog', (dialog) => dialog.accept());
		await moderated.getByRole('button', { name: 'Als Admin entfernen' }).click();
		await expect(page.getByTestId('comment-message')).toHaveText('Kommentar gelöscht.');
		await expect(moderated).toHaveCount(0);

		await member.getByTestId('withdraw-issue-rating').click();
		await expect(member.getByText('Wie gefällt dir dieses Heft?')).toBeVisible();
	} finally {
		await memberContext.request.delete(`/api/v1/me/issue-ratings/${issueId}`);
		await memberContext.close();
		await visitorContext.close();
	}
});
