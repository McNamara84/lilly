import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';
import { confirmQuestion } from './collection-helpers';
import { expect, test } from './fixtures';
import { cancelOpenTrade } from './trade-helpers';

type TradeFixtureItem = {
	entry_id: number;
	wanted_entry_id: number;
	issue_id: number;
	condition_grade: string;
	edition_specified: boolean;
	wanted_edition_specified: boolean;
};

type AcceptedTradeFixture = {
	thread_id: number;
	my_offers: TradeFixtureItem[];
	partner_offers: TradeFixtureItem[];
};

async function requireSuccessful(response: APIResponse) {
	if (!response.ok()) {
		throw new Error(`Fixture restoration failed (${response.status()}): ${await response.text()}`);
	}
}

async function restoreCompletedTradeFixture(
	request: APIRequestContext,
	received: TradeFixtureItem,
	offered: TradeFixtureItem,
	wantedNotes: string,
	offerNotes: string
) {
	const removeReceived = await request.delete(`/api/v1/me/collection/${received.wanted_entry_id}`);
	if (!removeReceived.ok()) {
		throw new Error(
			`Could not remove the received E2E entry (${removeReceived.status()}): ${await removeReceived.text()}`
		);
	}

	await requireSuccessful(
		await request.post('/api/v1/me/collection', {
			data: {
				issue_id: received.issue_id,
				status: 'wanted',
				edition_specified: received.wanted_edition_specified,
				notes: wantedNotes
			}
		})
	);
	await requireSuccessful(
		await request.post('/api/v1/me/collection', {
			data: {
				issue_id: offered.issue_id,
				status: 'duplicate',
				condition_grade: offered.condition_grade,
				edition_specified: offered.edition_specified,
				notes: offerNotes
			}
		})
	);
}

async function firstMaddraxIssueId(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const response = await fetch('/api/v1/series/maddrax/issues?page=1&per_page=1');
		if (!response.ok) throw new Error('Could not load the demo issue');
		const body = (await response.json()) as { data: Array<{ id: number }> };
		if (!body.data[0]) throw new Error('The demo issue is missing');
		return body.data[0].id;
	});
}

async function ensureOwned(request: APIRequestContext, issueId: number) {
	const currentResponse = await request.get(`/api/v1/me/collection/by-issue/${issueId}`);
	await requireSuccessful(currentResponse);
	const current = (await currentResponse.json()) as { id: number } | null;
	await requireSuccessful(
		current
			? await request.patch(`/api/v1/me/collection/${current.id}`, {
					data: { status: 'owned', condition_grade: 'Z2' }
				})
			: await request.post('/api/v1/me/collection', {
					data: { issue_id: issueId, status: 'owned', condition_grade: 'Z2' }
				})
	);
}

async function removeCollectionEntry(page: Page, issueId: number) {
	await page.evaluate(async (id) => {
		const currentResponse = await fetch(`/api/v1/me/collection/by-issue/${id}`);
		if (!currentResponse.ok) throw new Error('Could not inspect the demo collection entry');
		const current = (await currentResponse.json()) as { id: number } | null;
		if (!current) return;
		const response = await fetch(`/api/v1/me/collection/${current.id}`, { method: 'DELETE' });
		if (!response.ok) throw new Error('Could not remove the demo collection entry');
	}, issueId);
}

test.describe('Trade lists', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
	});

	test('duplicate offer and wanted issue workflows stay synchronized with the collection', async ({
		page,
		request
	}) => {
		const issueId = await firstMaddraxIssueId(page);
		await ensureOwned(request, issueId);

		try {
			await page.goto('/collection/add');
			await expect(page.getByTestId('loading-indicator')).toBeHidden({ timeout: 10000 });
			await page.getByTestId('series-card').filter({ hasText: 'Maddrax' }).click();
			await expect(page.getByTestId('series-status-cell').first()).toBeVisible();
			await page.getByTestId('series-status-cell').first().click();
			await page.getByTestId('status-duplicate').click();
			await page.getByTestId('save-button').click();
			await expect(page.getByTestId('issue-detail-sheet')).toBeHidden({ timeout: 5000 });

			await page.goto('/trades/offers');
			const offer = page.getByTestId('offer-card').filter({ hasText: 'Der Gott aus dem Eis' });
			await expect(offer).toHaveCount(1);
			await expect(offer).toContainText('Der Gott aus dem Eis');
			await expect(offer).toContainText('Zustand');
			await offer.getByRole('button', { name: 'Nicht mehr tauschbar' }).click();
			await expect(offer).toHaveCount(0);

			await removeCollectionEntry(page, issueId);
			await page.goto('/trades/wanted/add');
			await expect(page.getByTestId('series-select')).toBeVisible();
			await page.getByTestId('series-select').selectOption('maddrax');
			// A full page of cards must remain interactive, including in software-rendered WebKit.
			await expect(page.getByTestId('candidate-item')).toHaveCount(50);
			const candidate = page
				.getByTestId('candidate-item')
				.filter({ hasText: 'Der Gott aus dem Eis' });
			await expect(candidate).toHaveCount(1);
			await expect(candidate).toContainText('Der Gott aus dem Eis');
			await candidate.getByRole('checkbox').check();
			await page.getByTestId('add-selection').click();
			await expect(candidate.getByRole('checkbox')).toBeDisabled();

			await page.goto('/trades/wanted');
			const wanted = page.getByTestId('wanted-card').filter({ hasText: 'Der Gott aus dem Eis' });
			await expect(wanted).toHaveCount(1);
			await expect(wanted).toContainText('Der Gott aus dem Eis');
			await wanted.getByRole('button', { name: 'Entfernen' }).click();
			await expect(wanted).toHaveCount(0);
		} finally {
			// Restore through an independent API context even if the browser timed out or closed.
			const [restoration] = await Promise.allSettled([ensureOwned(request, issueId)]);
			expect.soft(restoration, 'The demo collection entry must be restored').toMatchObject({
				status: 'fulfilled'
			});
		}
	});

	test('match, proposal, acceptance and bidirectional messages form one complete flow', async ({
		page,
		browser,
		playwright
	}, testInfo) => {
		// Two members and an administrator take part. After a timeout the fixtures would be used up.
		test.slow();
		let tradeId: number | undefined;
		let completed = false;
		let partner: APIRequestContext | undefined;
		let acceptedTrade: AcceptedTradeFixture | undefined;
		try {
			await page.goto('/trades');
			const match = page
				.getByTestId('trade-match-card')
				.filter({ hasText: `E2E Partner ${testInfo.parallelIndex}` });
			await expect(match).toHaveCount(1);
			const proposalResponsePromise = page.waitForResponse(
				(response) =>
					response.request().method() === 'POST' &&
					/\/api\/v1\/me\/matches\/\d+\/proposals$/.test(new URL(response.url()).pathname)
			);
			await match.getByRole('button', { name: 'Tausch vorschlagen' }).click();
			const proposalResponse = await proposalResponsePromise;
			expect(proposalResponse.ok(), await proposalResponse.text()).toBe(true);
			tradeId = ((await proposalResponse.json()) as { id: number }).id;
			expect(tradeId).toBeGreaterThan(0);
			const tradeLink = page.getByRole('link', { name: 'Details und Nachrichten' });
			await expect(tradeLink).toBeVisible();
			await Promise.all([page.waitForURL(/\/trades\/\d+\/?$/), tradeLink.click()]);
			await expect(page.getByRole('heading', { name: /Tausch mit E2E Partner/ })).toBeVisible();
			const tradePath = new URL(page.url()).pathname;
			const tradeIdMatch = tradePath.match(/^\/trades\/(\d+)\/?$/);
			expect(tradeIdMatch).not.toBeNull();
			expect(Number(tradeIdMatch![1])).toBe(tradeId);

			const baseURL = testInfo.project.use.baseURL;
			if (typeof baseURL !== 'string') throw new TypeError('E2E baseURL must be configured');
			partner = await playwright.request.newContext({ baseURL });
			const login = await partner.post('/api/v1/auth/login', {
				data: {
					email: `e2e-partner-${testInfo.parallelIndex}@lilly.app`,
					password: 'e2e-partner-password'
				}
			});
			await expect(login).toBeOK();
			const accepted = await partner.post(`/api/v1/me/trades/${tradeId}/accept`);
			await expect(accepted).toBeOK();
			const trade = (await accepted.json()) as AcceptedTradeFixture;
			acceptedTrade = trade;
			expect(trade.my_offers[0]).toMatchObject({
				condition_grade: 'Z2',
				edition: { name: '1. Auflage', is_only: true },
				edition_specified: true,
				wanted_edition_specified: true
			});
			expect(trade.partner_offers[0]).toMatchObject({
				condition_grade: 'Z1',
				edition: { name: '1. Auflage', is_only: true },
				edition_specified: true,
				wanted_edition_specified: true
			});
			const message = await partner.post(`/api/v1/me/messages/${trade.thread_id}`, {
				data: {
					client_message_id: crypto.randomUUID(),
					content: 'Ich versende gern als BüWa.'
				}
			});
			await expect(message).toBeOK();

			await page.reload();
			await expect(page.getByText('Aktiv')).toBeVisible();
			await expect(page.getByText('Ich versende gern als BüWa.')).toBeVisible();
			await page.getByRole('textbox', { name: 'Nachricht' }).fill('Perfekt, danke!');
			await page.getByRole('button', { name: 'Senden' }).click();
			await expect(page.getByText('Perfekt, danke!')).toBeVisible();

			const history = await partner.get(`/api/v1/me/messages/${trade.thread_id}`);
			await expect(history).toBeOK();
			const conversation = await history.json();
			expect(conversation.trade_id).toBe(tradeId);
			expect(conversation.data).toContainEqual(
				expect.objectContaining({ content: 'Perfekt, danke!' })
			);
			await page.getByRole('link', { name: 'Nachrichten lesen' }).click();
			await expect(page).toHaveURL(new RegExp('/messages/' + trade.thread_id + '$'));
			await expect(page.getByRole('heading', { name: 'Euer Tausch' })).toBeVisible();
			await expect(page.getByRole('link', { name: 'Tausch ansehen' })).toHaveAttribute(
				'href',
				'/trades/' + tradeId
			);
			await expect(page.getByText('Perfekt, danke!')).toBeVisible();

			// The offered copy belongs to the partner now. The question stays open and says why.
			await page.goto(`/issues/${trade.partner_offers[0].issue_id}`);
			await page
				.getByTestId('issue-detail-collection-panel')
				.getByRole('button', { name: 'Entfernen' })
				.click();
			const removal = page.getByRole('alertdialog', { name: 'Eintrag entfernen?' });
			await removal.getByTestId('confirm-button').click();
			const refusal =
				'Dieses Exemplar gehört zu einem angenommenen Tausch. Schließe den Tausch zuerst ab oder brich ihn ab.';
			await expect(removal.getByTestId('confirm-error')).toHaveText(refusal);
			await page.keyboard.press('Escape');

			// A refused change must not look like a saved one, and the typed note stays.
			await page.getByLabel('Notizen').fill('Mit Aufkleber');
			await page.getByRole('button', { name: 'Speichern', exact: true }).click();
			await expect(page.getByTestId('entry-message')).toHaveText(refusal);
			await expect(page.getByLabel('Notizen')).toHaveValue('Mit Aufkleber');
			await page.goto(tradePath);

			const firstCompletionResponse = page.waitForResponse(
				(response) =>
					response.request().method() === 'POST' &&
					new URL(response.url()).pathname === `/api/v1/me/trades/${tradeId}/complete`
			);
			await expect(page.getByTestId('cancel-trade-button')).toBeVisible();
			await page.getByRole('button', { name: 'Tausch als erhalten bestätigen' }).click();
			await confirmQuestion(page, 'Erhalt bestätigen?');
			const firstCompletion = await firstCompletionResponse;
			expect(firstCompletion.ok(), await firstCompletion.text()).toBe(true);
			const awaitingPartner = (await firstCompletion.json()) as {
				status: string;
				my_completion_confirmed_at: string | null;
				partner_completion_confirmed_at: string | null;
			};
			expect(awaitingPartner.status).toBe('accepted');
			expect(awaitingPartner.my_completion_confirmed_at).not.toBeNull();
			expect(awaitingPartner.partner_completion_confirmed_at).toBeNull();
			await expect(page.getByTestId('completion-waiting')).toBeVisible();

			// From now on neither side can take the copies back.
			await expect(page.getByTestId('trade-locked-hint')).toBeVisible();
			await expect(page.getByTestId('cancel-trade-button')).toHaveCount(0);
			const partnerContext = await browser.newContext({
				storageState: await partner.storageState()
			});
			try {
				const partnerPage = await partnerContext.newPage();
				await partnerPage.goto(`/trades/${tradeId}`);
				await expect(partnerPage.getByTestId('complete-trade-button')).toBeVisible();
				await expect(partnerPage.getByTestId('trade-locked-hint')).toBeVisible();
				await expect(partnerPage.getByTestId('cancel-trade-button')).toHaveCount(0);
			} finally {
				await partnerContext.close();
			}
			const refused = await partner.post(`/api/v1/me/trades/${tradeId}/cancel`);
			expect(refused.status()).toBe(409);
			expect(((await refused.json()) as { code: string }).code).toBe('trade_receipt_confirmed');

			// The worker account is also an administrator.
			await page.goto('/admin');
			await page.getByTestId('admin-nav-trades').click();
			const oneSided = page.getByRole('article', { name: `Tausch Nr. ${tradeId}`, exact: true });
			await expect(oneSided).toContainText('Es fehlt die Bestätigung von');
			await expect(oneSided).not.toContainText('Perfekt, danke!');
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			// WebKit does not focus buttons on a click, so only a key press can return the focus.
			await oneSided.getByTestId('end-trade-button').press('Enter');
			await expect(
				page.getByRole('alertdialog', { name: `Tausch Nr. ${tradeId} beenden?` })
			).toBeVisible();
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page.getByTestId('cancel-button').click();
			await expect(oneSided.getByTestId('end-trade-button')).toBeFocused();
			await page.goto(`/trades/${tradeId}`);

			const secondCompletion = await partner.post(`/api/v1/me/trades/${tradeId}/complete`);
			completed = secondCompletion.ok();
			await expect(secondCompletion).toBeOK();
			const completedTrade = (await secondCompletion.json()) as {
				status: string;
				completed_at: string | null;
			};
			expect(completedTrade.status).toBe('completed');
			expect(completedTrade.completed_at).not.toBeNull();

			// The accepted response is viewed as the partner: their `my_offers`
			// are the issues received by the browser user.
			const receivedIssueId = trade.my_offers[0].issue_id;
			const sentIssueId = trade.partner_offers[0].issue_id;
			const receivedCollection = await page.request.get(
				`/api/v1/me/collection?issue_id=${receivedIssueId}`
			);
			await expect(receivedCollection).toBeOK();
			const receivedBody = (await receivedCollection.json()) as {
				data: Array<{
					id: number;
					status: string;
					condition_grade: string | null;
					edition_specified: boolean;
				}>;
			};
			expect(receivedBody.data).toContainEqual(
				expect.objectContaining({
					id: trade.my_offers[0].wanted_entry_id,
					status: 'owned',
					condition_grade: trade.my_offers[0].condition_grade,
					edition_specified: trade.my_offers[0].edition_specified
				})
			);
			const sentCollection = await page.request.get(
				`/api/v1/me/collection?issue_id=${sentIssueId}`
			);
			await expect(sentCollection).toBeOK();
			expect(
				((await sentCollection.json()) as { data: Array<{ id: number }> }).data
			).not.toContainEqual(expect.objectContaining({ id: trade.partner_offers[0].entry_id }));

			await page.reload();
			await expect(page.getByText('Abgeschlossen', { exact: true })).toBeVisible();
			await expect(page.getByTestId('completion-finished')).toBeVisible();
			await expect(page.getByText('Perfekt, danke!')).toBeVisible();

			const rating = await partner.put(`/api/v1/me/trades/${tradeId}/rating`, {
				data: { reliability: 5, condition_accuracy: 3 }
			});
			await expect(rating).toBeOK();
			await page.reload();
			await expect(page.getByTestId('received-rating')).toContainText(
				'Zuverlässigkeit 5 von 5, Zustandsangaben 3 von 5'
			);
			await page.getByTestId('reliability-4').check();
			await page.getByTestId('condition_accuracy-5').check();
			await page.getByTestId('save-rating').click();
			await expect(page.getByTestId('rating-message')).toHaveText('Bewertung gespeichert.');
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page.reload();
			await expect(page.getByTestId('reliability-4')).toBeChecked();
			await page.getByTestId('withdraw-rating').click();
			await expect(page.getByTestId('rating-message')).toHaveText('Bewertung zurückgezogen.');

			// The rated member reports the rating. The worker account is also an administrator.
			await page.getByTestId('report-rating').click();
			await page.getByLabel('Hat nichts mit diesem Tausch zu tun').check();
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page.getByTestId('report-submit').click();
			await page.getByTestId('report-close').click();
			await expect(page.getByTestId('report-state')).toContainText('Die Administration prüft sie.');
			await page.goto('/admin/reports');
			const reported = page
				.getByTestId('reported-entry')
				.filter({ hasText: new RegExp(`Tausch ${tradeId},`) });
			await expect(reported.getByTestId('reported-scores')).toContainText(
				'Zuverlässigkeit 5 von 5, Zustandsangaben 3 von 5'
			);
			await expect(reported).not.toContainText('Perfekt, danke!');
			page.once('dialog', (dialog) => dialog.accept());
			await reported.getByTestId('remove-content').click();
			await expect(page.getByTestId('decision-message')).toContainText('Der Inhalt wurde entfernt');
			const repeated = await partner.put(`/api/v1/me/trades/${tradeId}/rating`, {
				data: { reliability: 1, condition_accuracy: 1 }
			});
			expect(repeated.status()).toBe(409);
			await page.goto(`/trades/${tradeId}`);
			await expect(page.getByTestId('report-state')).toContainText('hat die Bewertung');
			await expect(page.getByTestId('received-rating')).toHaveCount(0);

			await page.goto('/trades');
			await page.getByTestId('trade-history-tab').click();
			await expect(
				page.getByTestId('trade-summary-card').filter({
					has: page.locator(`a[href="/trades/${tradeId}"]`),
					hasText: 'Abgeschlossen'
				})
			).toBeVisible();
		} finally {
			try {
				if (completed && acceptedTrade && partner) {
					// The response is from the partner's perspective: their offers were
					// received by the browser user and vice versa.
					// Restore both sides sequentially. The cleanup touches the same completed
					// trade pair in inverse directions, so parallel cleanup can deadlock in
					// MariaDB even though the user-visible completion itself succeeded.
					const browserRestoration = await Promise.allSettled([
						restoreCompletedTradeFixture(
							page.request,
							acceptedTrade.my_offers[0],
							acceptedTrade.partner_offers[0],
							'Deterministic worker wish',
							'Deterministic worker offer'
						)
					]);
					const partnerRestoration = await Promise.allSettled([
						restoreCompletedTradeFixture(
							partner,
							acceptedTrade.partner_offers[0],
							acceptedTrade.my_offers[0],
							'Deterministic partner wish',
							'Deterministic partner offer'
						)
					]);
					const restorations = [...browserRestoration, ...partnerRestoration];
					const failedRestoration = restorations.find((result) => result.status === 'rejected');
					expect
						.soft(failedRestoration, 'Both completed-trade fixtures must be restored')
						.toBeUndefined();
				} else if (tradeId !== undefined) {
					await cancelOpenTrade(page.request, tradeId);
				}
			} finally {
				await partner?.dispose();
			}
		}
	});

	test('trade list pages have no automatically detectable accessibility violations', async ({
		page
	}) => {
		await page.goto('/trades');
		await expect(page.getByRole('heading', { level: 1, name: 'Tausch' })).toBeVisible();
		let results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);

		await page.goto('/trades/wanted/add');
		await expect(page.getByTestId('series-select')).toBeVisible();
		results = await new AxeBuilder({ page }).analyze();
		expect(results.violations).toEqual([]);
	});
});
