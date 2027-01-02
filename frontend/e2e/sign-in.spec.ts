import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures';

// Every test starts signed out. Without the service worker, `page.route` sees every request.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' });

const OPTIONS = '**/api/v1/auth/options';
const EMAIL = 'email-input';
const PASSWORD = 'password-input';

/** The E2E server knows no Google or GitHub, and not every browser build knows passkeys. */
async function withAllMethods(page: Page, until: Promise<void> = Promise.resolve()) {
	await page.addInitScript(() => {
		const define = (target: object, name: string, value: unknown) =>
			Object.defineProperty(target, name, { configurable: true, value });
		define(
			window,
			'PublicKeyCredential',
			class {
				static isConditionalMediationAvailable = () => Promise.resolve(false);
			}
		);
		const refuse = () => Promise.reject(new DOMException('', 'NotAllowedError'));
		define(navigator, 'credentials', { create: refuse, get: refuse });
	});
	// Read once: a page that is left at once must not end a request of this handler.
	const options = await (await page.request.get('/api/v1/auth/options')).json();
	const json = { ...options, passkeys: true, oauth: { google: true, github: true } };
	await page.route(OPTIONS, async (route) => {
		await until;
		await route.fulfill({ json });
	});
}

/** Press and release like a person: the page can change in between. */
async function press(page: Page, target: Locator, isMobile: boolean) {
	if (isMobile) return target.tap();
	await target.scrollIntoViewIfNeeded();
	const { x, y, width, height } = (await target.boundingBox())!;
	await page.mouse.move(x + width / 2, y + height / 2);
	await page.mouse.down();
	await page.mouse.up();
}

interface Target {
	name: string;
	find: (page: Page) => Locator;
	/** Presses the target once and expects its effect. */
	works: (page: Page, pressOnce: () => Promise<void>) => Promise<void>;
}

const leadsTo = (name: string, testid: string | null, url: string): Target => ({
	name,
	find: (page) =>
		testid ? page.getByTestId(testid) : page.getByRole('main').getByRole('link', { name }),
	works: async (page, pressOnce) => {
		await pressOnce();
		await expect(page).toHaveURL(url);
	}
});

const reports = (name: string, testid: string): Target => ({
	name,
	find: (page) => page.getByTestId(testid),
	works: async (page, pressOnce) => {
		await pressOnce();
		await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible();
	}
});

const starts = (name: string, testid: string, path: string): Target => ({
	name,
	find: (page) => page.getByTestId(testid),
	works: async (page, pressOnce) => {
		await page.route(`**/api/v1/auth/${path}`, (route) => route.abort());
		const request = page.waitForRequest(`**/api/v1/auth/${path}`);
		await pressOnce();
		await request;
	}
});

const PROVIDERS = [
	starts('Google', 'oauth-google', 'oauth/google/start'),
	starts('GitHub', 'oauth-github', 'oauth/github/start')
];

const CONSENT: Target = {
	name: 'Zustimmung',
	find: (page) => page.getByTestId('privacy-consent-checkbox'),
	works: async (page, pressOnce) => {
		await pressOnce();
		await expect(page.getByTestId('privacy-consent-checkbox')).toBeChecked();
	}
};

const PRIVACY: Target = {
	name: 'Datenschutzerklärung',
	find: (page) => page.getByRole('link', { name: 'Datenschutzerklärung' }),
	works: async (page, pressOnce) => {
		const popup = page.waitForEvent('popup');
		await pressOnce();
		await expect(await popup).toHaveURL('/privacy');
		await (await popup).close();
	}
};

const FORMS: { path: string; fields: Record<string, string>; targets: Target[] }[] = [
	{
		path: '/login',
		fields: { [EMAIL]: 'keine-adresse', [PASSWORD]: 'x' },
		targets: [
			reports('Anmelden', 'submit-button'),
			leadsTo('Passwort vergessen?', 'forgot-password-link', '/forgot-password'),
			leadsTo('Registrieren', null, '/register'),
			starts('Mit Passkey anmelden', 'passkey-login', 'passkeys/login/start'),
			leadsTo('Passkey verloren?', 'passkey-lost-link', '/forgot-password'),
			...PROVIDERS
		]
	},
	{
		path: '/register',
		fields: {
			'display-name-input': 'x',
			[EMAIL]: 'keine-adresse',
			[PASSWORD]: 'x',
			'password-confirmation-input': 'y'
		},
		targets: [
			CONSENT,
			PRIVACY,
			reports('Registrieren', 'submit-button'),
			leadsTo('Anmelden', null, '/login'),
			reports('Mit Passkey registrieren', 'passkey-register')
		]
	},
	{
		path: '/forgot-password',
		fields: { 'reset-email-input': 'keine-adresse' },
		targets: [
			reports('Link anfordern', 'reset-request-submit'),
			leadsTo('Zurück zur Anmeldung', null, '/login')
		]
	},
	{
		path: `/reset-password?token=${'a'.repeat(64)}`,
		fields: { 'new-password-input': 'x', 'new-password-confirmation-input': 'y' },
		targets: [reports('Passwort ändern', 'reset-confirm-submit')]
	}
];

for (const { path, fields, targets } of FORMS) {
	test.describe(`The first click on ${path.split('?')[0]} counts`, () => {
		for (const [field, wrong] of Object.entries(fields)) {
			test(`after leaving ${field}`, async ({ page, isMobile }) => {
				await withAllMethods(page);
				for (const value of ['', wrong]) {
					for (const target of targets) {
						await test.step(`${value ? 'wrong' : 'empty'}, then ${target.name}`, async () => {
							await page.goto(path);
							await expect(target.find(page)).toBeEnabled();
							await page.getByTestId(field).fill(value);
							await page.getByTestId(field).focus();
							await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);
							await target.works(page, () => press(page, target.find(page), isMobile));
						});
					}
				}
			});
		}
	});
}

/** Position and size of everything in the card that can be operated, except the sign-in methods. */
function positions(page: Page) {
	return page
		.locator('main :is(.access-form, .glass-elevated):has(form)')
		.evaluate(async (card) => {
			await document.fonts.ready;
			return [...card.querySelectorAll('a, button, input')]
				.filter((element) => !element.closest('[data-testid="sign-in-methods"]'))
				.map((element) => {
					const { x, y, width, height } = element.getBoundingClientRect();
					return [element.id || element.textContent?.trim(), x, y, width, height];
				});
		});
}

/** What appears on the page once the configured methods are known. */
const lateContent = (page: Page, path: string) =>
	path === '/forgot-password'
		? page.getByText('Hat dein Konto kein Passwort')
		: page.getByTestId('sign-in-methods');

for (const path of ['/login', '/register', '/forgot-password']) {
	for (const width of [320, 375, 1280]) {
		test(`nothing on ${path} moves when the methods appear at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 812 });
			let answer = () => {};
			await withAllMethods(page, new Promise((resolve) => (answer = resolve)));
			await page.goto(path);
			await expect(page.locator('form input').first()).toBeEnabled();
			await expect(lateContent(page, path)).toBeHidden();
			const before = await positions(page);
			expect(before.length).toBeGreaterThanOrEqual(3);

			answer();
			await expect(lateContent(page, path)).toBeVisible();
			expect(await positions(page)).toEqual(before);
		});
	}

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`${path} with all methods is accessible in the ${colorScheme} theme`, async ({ page }) => {
			await page.emulateMedia({ colorScheme });
			await withAllMethods(page);
			await page.goto(path);
			await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
			await expect(lateContent(page, path)).toBeVisible();
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
		});
	}
}

test.describe('After signing in', () => {
	const ADD_PAGE = '/collection/add?series=maddrax';

	async function signIn(page: Page, { parallelIndex }: TestInfo) {
		await page.getByTestId(EMAIL).fill(`e2e-partner-${parallelIndex}@lilly.app`);
		await page.getByTestId(PASSWORD).fill('e2e-partner-password');
		await page.getByTestId('submit-button').click();
	}

	test('the requested page opens with its parameters', async ({ page }, testInfo) => {
		await page.goto('/explore');
		await page.goto(ADD_PAGE);
		await expect(page).toHaveURL(`/login?return_to=${encodeURIComponent(ADD_PAGE)}`);
		await signIn(page, testInfo);
		await expect(page).toHaveURL(ADD_PAGE);
		await expect(page.getByTestId('main-navigation')).toBeVisible();

		// Neither the sign-in nor the page that asked for it stays in the history.
		await page.goBack();
		await expect(page).toHaveURL('/explore');
	});

	test('the detour to the registration keeps the requested page', async ({ page }) => {
		const query = `?return_to=${encodeURIComponent(ADD_PAGE)}`;
		await page.goto(`/login${query}`);
		await page.getByRole('main').getByRole('link', { name: 'Registrieren' }).click();
		await expect(page).toHaveURL(`/register${query}`);
		await page.getByRole('main').getByRole('link', { name: 'Anmelden' }).click();
		await expect(page).toHaveURL(`/login${query}`);
	});

	test('an address of another site leads to the start page', async ({ page }, testInfo) => {
		await page.goto('/login?return_to=//evil.example');
		await signIn(page, testInfo);
		await expect(page).toHaveURL('/');
	});

	test('a visitor returns to the same issue', async ({ page }, testInfo) => {
		const issues = (await (
			await page.request.get('/api/v1/series/maddrax/issues?page=1&per_page=20')
		).json()) as { data: { id: number }[] };
		const issue = `/issues/${issues.data[testInfo.parallelIndex % issues.data.length].id}`;
		await page.goto(issue);
		await page.getByRole('link', { name: 'Melde dich an' }).click();
		await expect(page).toHaveURL(`/login?return_to=${encodeURIComponent(issue)}`);
		await signIn(page, testInfo);
		await expect(page).toHaveURL(issue);
		await expect(page.getByTestId('main-navigation')).toBeVisible();
	});

	test('members do not see the forms', async ({ page }, testInfo) => {
		await page.goto('/login');
		await signIn(page, testInfo);
		await expect(page).toHaveURL('/');
		for (const path of ['/login', '/register']) {
			await page.goto(path);
			await expect(page).toHaveURL('/');
			await expect(page.getByTestId('main-navigation')).toBeVisible();
		}
	});

	test('the next person does not get a page of the member who signed out', async ({
		page,
		context
	}, testInfo) => {
		await page.goto('/login');
		await signIn(page, testInfo);
		await expect(page).toHaveURL('/');
		// One page the browser loads itself, and two the app opens.
		await page.goto('/profile');
		await page.getByTestId('messages-link').click();
		await expect(page).toHaveURL('/messages');
		await page.getByTestId('collection-link').click();
		await expect(page).toHaveURL('/collection');
		const other = await context.newPage();
		await other.goto('/trades');
		await expect(other.getByTestId('main-navigation')).toBeVisible();

		await page.getByTestId('header-logout-button').click();
		await expect(page.getByTestId(EMAIL)).toBeEnabled();
		await expect(page).toHaveURL('/login');
		await expect(other.getByTestId(EMAIL)).toBeEnabled();
		await expect(other).toHaveURL('/login');

		// Back at `/messages`, then the reloaded sign-in, then back at `/profile`.
		await page.goBack();
		await expect(page.getByTestId(EMAIL)).toBeEnabled();
		await expect(page).toHaveURL('/login');
		await page.reload();
		await expect(page.getByTestId(EMAIL)).toBeEnabled();
		await page.goBack();
		await expect(page.getByTestId(EMAIL)).toBeEnabled();
		await expect(page).toHaveURL('/login');
	});
});

test('visitors read no setting names on the imprint', async ({ page }) => {
	await page.goto('/imprint');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	await expect(page.locator('body')).not.toContainText('IMPRINT_');
});

test('administrators see which settings are missing', async ({ page }) => {
	const login = await page.request.post('/api/v1/auth/login', {
		data: { email: 'demo@lilly.app', password: 'demo1234' }
	});
	expect(login.ok()).toBe(true);
	await page.goto('/admin/warnings');
	const setup = page.getByRole('region', { name: 'Einrichtung' });
	await expect(setup.getByTestId('setup-warning').first()).toContainText('IMPRINT_OPERATOR_NAME');
	expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
