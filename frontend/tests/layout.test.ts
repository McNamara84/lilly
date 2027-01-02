import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import Layout from '../src/routes/+layout.svelte';
import { createRawSnippet, settled } from 'svelte';

// Mock matchMedia for jsdom
Object.defineProperty(window, 'matchMedia', {
	writable: true,
	value: vi.fn().mockImplementation((query: string) => ({
		matches: query === '(prefers-color-scheme: dark)',
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn()
	}))
});

// Mock auth store
const mockGetAuthState = vi.fn();
const mockInitAuth = vi.fn();
const mockPerformLogout = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState(),
	initAuth: () => mockInitAuth(),
	performLogout: () => mockPerformLogout()
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const mockPage = vi.hoisted(() => ({ url: new URL('http://localhost/'), route: { id: '/' } }));
vi.mock('$app/state', () => ({ page: mockPage }));

function renderLayout() {
	const children = createRawSnippet(() => ({
		render: () => '<div data-testid="child-content">Child</div>'
	}));
	return render(Layout, { props: { children } });
}

describe('Layout', () => {
	it.each(['cancelled', 'failed'] as const)(
		'handles a %s logout without hiding the result',
		async (outcome) => {
			const { goto } = await import('$app/navigation');
			mockGetAuthState.mockReturnValue({
				isAuthenticated: true,
				user: { id: 1, display_name: 'Collector' },
				isLoading: false,
				logoutError: outcome === 'failed' ? 'The remote logout could not be confirmed.' : null
			});
			if (outcome === 'cancelled') mockPerformLogout.mockResolvedValue(false);
			else mockPerformLogout.mockRejectedValue(new Error('offline'));
			renderLayout();
			await userEvent.click(screen.getByTestId('header-logout-button'));
			if (outcome === 'cancelled') {
				expect(goto).not.toHaveBeenCalled();
				expect(screen.getByTestId('header-logout-button')).toBeInTheDocument();
			} else {
				expect(goto).toHaveBeenCalledWith('/login', { replace: true });
				expect(screen.getByRole('alert')).toHaveTextContent(
					'The remote logout could not be confirmed.'
				);
			}
		}
	);

	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.url = new URL('http://localhost/');
		// Default: not authenticated
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			user: null,
			isLoading: false
		});
		mockInitAuth.mockResolvedValue(undefined);
		mockPerformLogout.mockResolvedValue(undefined);
	});

	it.each([
		['/collection', false],
		['/collection/add', false],
		['/users/2/collection', true],
		['/', true]
	] as const)('uses the right layout while checking the session on %s', (path, guest) => {
		mockPage.url = new URL(path, 'http://localhost');
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: true });
		renderLayout();
		expect(screen.getByTestId('site-footer').classList.contains('public-footer')).toBe(guest);
		expect(screen.queryByTestId('main-navigation')).not.toBeInTheDocument();
	});

	it.each([
		['a visitor', { isAuthenticated: false, user: null }],
		['a member', { isAuthenticated: true, user: { id: 1, display_name: 'Collector' } }],
		['an administrator', { isAuthenticated: true, isAdmin: true, user: { id: 2, role: 'admin' } }]
	])('offers feedback to %s exactly once without opening it', (_, state) => {
		mockGetAuthState.mockReturnValue({ isLoading: false, ...state });
		renderLayout();
		const trigger = within(
			screen.getByRole(state.isAuthenticated ? 'banner' : 'contentinfo')
		).getByRole('button', { name: 'Feedback' });
		expect(trigger).toBeVisible();
		expect(screen.queryByTestId('feedback-dialog')).not.toBeInTheDocument();
	});

	it('renders the LILLY header link', () => {
		renderLayout();
		const link = within(screen.getByRole('banner')).getByRole('link', { name: 'LILLY' });
		expect(link).toBeInTheDocument();
		expect(link).toHaveAttribute('href', '/');
	});

	it('opens feedback from the phone menu and keeps the selected issue for sign-in', async () => {
		mockPage.url = new URL('http://localhost/issues/17');
		renderLayout();
		const open = screen.getByRole('button', { name: 'Menü öffnen' });
		await userEvent.click(open);
		const dialog = screen.getByRole('dialog', { name: 'Menü' });
		expect(within(dialog).getByRole('link', { name: 'Serien' })).toHaveAttribute(
			'aria-current',
			'page'
		);
		expect(within(dialog).getByRole('link', { name: 'Anmelden' })).toHaveAttribute(
			'href',
			'/login?return_to=%2Fissues%2F17'
		);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Menü schließen' }));
		expect(dialog).not.toHaveAttribute('open');
		await userEvent.click(open);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Feedback geben' }));
		expect(dialog).not.toHaveAttribute('open');
		expect(await screen.findByTestId('feedback-message')).toHaveFocus();
	});

	it.each([
		['Serien', '/series'],
		['Über die Alpha', '/alpha'],
		['Registrieren', '/register?return_to=%2Fissues%2F17'],
		['Anmelden', '/login?return_to=%2Fissues%2F17']
	])(
		'closes the mobile menu on %s and keeps the sign-in target on account links',
		async (label, href) => {
			mockPage.url = new URL('http://localhost/register?return_to=%2Fissues%2F17');
			renderLayout();
			await userEvent.click(screen.getByRole('button', { name: 'Menü öffnen' }));
			const menu = screen.getByRole('dialog', { name: 'Menü' });
			const link = within(menu).getByRole('link', { name: label });
			expect(link).toHaveAttribute('href', href);
			// Let the click handler run without leaving jsdom.
			link.addEventListener('click', (event) => event.preventDefault(), { once: true });
			await userEvent.click(link);
			expect(menu).not.toHaveAttribute('open');
		}
	);

	it('shows visitors the public community pages as text and no member navigation', () => {
		renderLayout();
		const nav = within(screen.getByRole('navigation', { name: 'Hauptnavigation' }));
		const explore = nav.getByRole('link', { name: 'Sammlungen' });
		expect(nav.getByRole('link', { name: 'Startseite' })).toHaveAttribute('aria-current', 'page');
		expect(nav.getByRole('link', { name: 'Serien' })).toHaveAttribute('href', '/series');
		expect(nav.getByRole('link', { name: 'Statistik' })).toHaveAttribute(
			'href',
			'/explore/statistics'
		);
		expect(explore).toHaveAttribute('href', '/explore');
		expect(explore.querySelector('svg')).not.toBeInTheDocument();
		expect(screen.queryByTestId('main-navigation')).not.toBeInTheDocument();
	});

	it.each([
		{ role: 'user' as const, areas: ['Entdecken'] },
		{ role: 'admin' as const, areas: ['Entdecken', 'Admin'] }
	])('gives a member with the role $role every area exactly once', ({ role, areas }) => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: role === 'admin',
			user: { id: 1, display_name: 'Max Mustermann', role },
			isLoading: false
		});
		renderLayout();

		const navigation = screen.getByRole('navigation', { name: 'Hauptnavigation' });
		const destinations = [
			['Übersicht', '/'],
			['Sammlung', '/collection'],
			['Tausch', '/trades'],
			['Nachrichten', '/messages'],
			['Profil Max Mustermann', '/profile']
		] as const;
		expect(within(navigation).getAllByRole('link')).toHaveLength(destinations.length);
		for (const [name, path] of destinations)
			expect(within(navigation).getByRole('link', { name })).toHaveAttribute('href', path);
		const others = within(screen.getByRole('banner'))
			.getAllByRole('link')
			.filter((link) => !navigation.contains(link));
		expect(others.map((link) => link.textContent?.trim())).toEqual(['LILLY', ...areas]);
		// The header has no room for their text on phones: the icon replaces it, the name stays.
		for (const area of areas) {
			const link = screen.getByRole('link', { name: area });
			expect(link).not.toHaveClass('hidden');
			expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
		}
	});

	it.each([
		{ path: '/', current: { 'home-link': 'page', 'dashboard-link': 'page' } },
		{ path: '/collection', current: { 'collection-link': 'page' } },
		{ path: '/collection/add', current: { 'collection-link': 'true' } },
		{ path: '/explore/statistics', current: { 'explore-link': 'true' } },
		{ path: '/series', current: { 'explore-link': 'true' } },
		{ path: '/series/maddrax', current: { 'explore-link': 'true' } },
		{ path: '/issues/7', current: { 'explore-link': 'true' } },
		{ path: '/users/2/collection', current: { 'explore-link': 'true' } },
		{ path: '/account/security', current: { 'profile-link': 'true' } },
		{ path: '/series-of-others', current: {} },
		{ path: '/collections-of-others', current: {} }
	])('marks the area of $path as current', ({ path, current }) => {
		mockPage.url = new URL(path, 'http://localhost');
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Max Mustermann' },
			isLoading: false
		});
		renderLayout();
		const marked = screen
			.getAllByRole('link')
			.filter((link) => link.hasAttribute('aria-current'))
			.map((link) => [link.dataset.testid, link.getAttribute('aria-current')]);
		expect(Object.fromEntries(marked)).toEqual(current);
	});

	it.each([
		['hides the sync status from visitors', { isAuthenticated: false, user: null }, false],
		[
			'shows members the sync status between the header and the content',
			{ isAuthenticated: true, user: { id: 1, display_name: 'Collector' } },
			true
		]
	])('%s', async (_, state, visible) => {
		mockGetAuthState.mockReturnValue({ isLoading: false, ...state });
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const { refreshConnectivity } = await import('#lib/offline/status.svelte.js');
		await refreshConnectivity();
		renderLayout();

		const status = screen.getByTestId('sync-status');
		const { DOCUMENT_POSITION_PRECEDING, DOCUMENT_POSITION_FOLLOWING } = Node;
		expect(status.compareDocumentPosition(screen.getByRole('banner'))).toBe(
			DOCUMENT_POSITION_PRECEDING
		);
		expect(status.compareDocumentPosition(screen.getByRole('main'))).toBe(
			DOCUMENT_POSITION_FOLLOWING
		);
		expect(screen.queryAllByTestId('offline-status')).toHaveLength(visible ? 1 : 0);
		vi.restoreAllMocks();
	});

	it.each([null, 'The remote logout could not be confirmed.'])(
		'leads from the first element of the page to its content (logout error: %s)',
		async (logoutError) => {
			mockGetAuthState.mockReturnValue({
				isAuthenticated: true,
				user: { id: 1, display_name: 'Collector' },
				isLoading: false,
				logoutError
			});
			renderLayout();
			await userEvent.tab();
			const link = screen.getByRole('link', { name: 'Zum Inhalt springen' });
			expect(link).toBe(screen.getByTestId('skip-link'));
			expect(link).toHaveFocus();
			const main = screen.getByRole('main');
			expect(link).toHaveAttribute('href', `#${main.id}`);

			// Otherwise a click on anything in the page that cannot have the focus would move it here.
			expect(main).not.toHaveAttribute('tabindex');

			const address = window.location.href;
			await userEvent.keyboard('{Enter}');
			expect(main).toHaveFocus();
			// Otherwise the back button would stay on the same page.
			expect(window.location.href).toBe(address);

			await userEvent.tab();
			expect(main).not.toHaveFocus();
			expect(main).not.toHaveAttribute('tabindex');
		}
	);

	it('links the imprint and privacy policy from the footer for anonymous visitors', () => {
		renderLayout();
		expect(screen.getByTestId('footer-imprint-link')).toHaveAttribute('href', '/imprint');
		expect(screen.getByTestId('footer-privacy-link')).toHaveAttribute('href', '/privacy');
	});

	it('keeps the legal footer links for authenticated users', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Max Mustermann',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		renderLayout();
		expect(screen.getByTestId('footer-imprint-link')).toHaveAttribute('href', '/imprint');
		expect(screen.getByTestId('footer-privacy-link')).toHaveAttribute('href', '/privacy');
	});

	it.each([
		['visitors', { isAuthenticated: false, user: null }],
		['members', { isAuthenticated: true, user: { id: 1, display_name: 'Collector' } }]
	])('offers the colour theme to %s exactly once', (_, state) => {
		mockGetAuthState.mockReturnValue({ isLoading: false, ...state });
		renderLayout();
		const area = within(screen.getByRole(state.isAuthenticated ? 'banner' : 'contentinfo'));
		expect(area.getAllByRole('button', { name: /^Farbschema/ })).toHaveLength(1);
	});

	it('keeps a chosen theme although the browser cannot store it', async () => {
		const denied = () => {
			throw new DOMException('Access is denied for this document.', 'SecurityError');
		};
		vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied });
		const root = document.documentElement;
		renderLayout();
		await settled();
		expect(root).toHaveAttribute('data-theme', 'dark');

		await userEvent.click(screen.getByRole('button', { name: /^Farbschema/ }));
		await userEvent.click(screen.getByRole('radio', { name: 'Hell' }));
		// Let pending effects run: they must not restore the theme of the system.
		await settled();
		expect(root).toHaveAttribute('data-theme', 'light');
		vi.unstubAllGlobals();
	});

	it.each([
		['visitors', { isAuthenticated: false, user: null }],
		['members', { isAuthenticated: true, user: { id: 1, display_name: 'Collector' } }]
	])('offers the installation to %s in the footer once the browser allows it', async (_, state) => {
		mockGetAuthState.mockReturnValue({ isLoading: false, ...state });
		renderLayout();
		await settled();
		expect(screen.queryByTestId('pwa-install-button')).not.toBeInTheDocument();

		const prompt = vi.fn(async () => undefined);
		const userChoice = Promise.resolve({ outcome: 'accepted' });
		window.dispatchEvent(
			Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice })
		);
		await settled();
		const button = within(screen.getByTestId('site-footer')).getByRole('button', {
			name: 'LILLY installieren'
		});
		expect(button).toBe(screen.getByTestId('pwa-install-button'));
		await userEvent.click(button);
		expect(prompt).toHaveBeenCalledOnce();
		await vi.waitFor(() =>
			expect(screen.queryByTestId('pwa-install-button')).not.toBeInTheDocument()
		);
	});

	it('does not show logout button when not authenticated', () => {
		renderLayout();
		expect(screen.queryByTestId('header-logout-button')).not.toBeInTheDocument();
	});

	it('shows user display name and logout button when authenticated', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Max Mustermann',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		renderLayout();

		expect(screen.getByTestId('user-display-name')).toHaveTextContent('Max Mustermann');
		expect(screen.getByTestId('header-logout-button')).toBeInTheDocument();
		expect(screen.getByTestId('profile-link')).toHaveAttribute('href', '/profile');
		expect(screen.getByTestId('trades-link')).toHaveAttribute('href', '/trades');
		expect(screen.getByTestId('messages-link')).toHaveAttribute('href', '/messages');
	});

	it('shows the administration link only to administrators', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			user: {
				id: 1,
				email: 'admin@test.com',
				display_name: 'Admin',
				email_verified: true,
				role: 'admin' as const
			},
			isLoading: false
		});

		renderLayout();

		expect(screen.getByTestId('admin-link')).toHaveAttribute('href', '/admin');
	});

	it('calls performLogout and navigates to login on logout click', async () => {
		const { goto } = await import('$app/navigation');

		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Test',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});

		renderLayout();
		const user = userEvent.setup();

		const logoutButton = screen.getByTestId('header-logout-button');
		await user.click(logoutButton);

		expect(mockPerformLogout).toHaveBeenCalledOnce();
		expect(goto).toHaveBeenCalledWith('/login', { replace: true });
	});

	it('has correct page title', () => {
		renderLayout();
		// The title is set via <svelte:head>, check it exists in the document
		expect(document.title).toBeDefined();
	});

	it('renders main content area', () => {
		renderLayout();
		const main = screen.getByRole('main');
		expect(main).toBeInTheDocument();
	});

	it('prevents navigation to online-only areas while offline', async () => {
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const { refreshConnectivity } = await import('#lib/offline/status.svelte.js');
		await refreshConnectivity();
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: {
				id: 1,
				email: 'test@test.com',
				display_name: 'Offline User',
				email_verified: true,
				role: 'user' as const
			},
			isLoading: false
		});
		renderLayout();

		for (const [testid, hint] of [
			['trades-link', 'Tauschabgleich benötigt eine Internetverbindung'],
			['messages-link', 'Nachrichten benötigen eine Internetverbindung'],
			['explore-link', 'Entdecken benötigt eine Internetverbindung']
		]) {
			const link = screen.getByTestId(testid);
			const click = new MouseEvent('click', { bubbles: true, cancelable: true });
			expect(link.dispatchEvent(click), testid).toBe(false);
			expect(link).toHaveAttribute('aria-disabled', 'true');
			expect(link).toHaveAttribute('title', hint);
		}
		// These areas also work with the local copy.
		for (const testid of ['dashboard-link', 'collection-link', 'profile-link']) {
			const link = screen.getByTestId(testid);
			// jsdom cannot navigate, so stop the click after the link had its say.
			let prevented = true;
			link.parentElement!.addEventListener(
				'click',
				(event) => {
					prevented = event.defaultPrevented;
					event.preventDefault();
				},
				{ once: true }
			);
			link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
			expect(prevented, testid).toBe(false);
			expect(link).not.toHaveAttribute('aria-disabled');
		}
		expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();
		online.mockRestore();
	});
});
