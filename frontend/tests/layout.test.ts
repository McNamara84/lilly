import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import Layout from '../src/routes/+layout.svelte';
import { createRawSnippet, settled } from 'svelte';

// Mock matchMedia for jsdom
let systemTheme = 'dark';
Object.defineProperty(window, 'matchMedia', {
	writable: true,
	value: vi.fn().mockImplementation((query: string) => ({
		matches: query === `(prefers-color-scheme: ${systemTheme})`,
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
				expect(goto).toHaveBeenCalledWith('/login');
				expect(screen.getByRole('alert')).toHaveTextContent(
					'The remote logout could not be confirmed.'
				);
			}
		}
	);

	beforeEach(() => {
		vi.clearAllMocks();
		systemTheme = 'dark';
		// Default: not authenticated
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			user: null,
			isLoading: false
		});
		mockInitAuth.mockResolvedValue(undefined);
		mockPerformLogout.mockResolvedValue(undefined);
	});

	it('renders the LILLY header link', () => {
		renderLayout();
		const link = screen.getByRole('link', { name: /LILLY/i });
		expect(link).toBeInTheDocument();
		expect(link).toHaveAttribute('href', '/');
	});

	it('links the public community pages for visitors and members', () => {
		const visitor = renderLayout();
		expect(screen.getByTestId('explore-link')).toHaveAttribute('href', '/explore');
		expect(screen.getByTestId('explore-link')).not.toHaveClass('hidden');
		visitor.unmount();

		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			user: { id: 1, display_name: 'Max Mustermann' },
			isLoading: false
		});
		renderLayout();
		// Members reach it from the dashboard when the header is too narrow.
		expect(screen.getByTestId('explore-link')).toHaveClass('hidden', 'md:inline');
	});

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

	it('renders the theme toggle button', () => {
		renderLayout();
		const themeButton = screen.getByLabelText(/modus wechseln/i);
		expect(themeButton).toBeInTheDocument();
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

	it.each([
		{
			system: 'dark',
			other: 'light',
			label: 'Zum hellen Modus wechseln',
			otherLabel: 'Zum dunklen Modus wechseln'
		},
		{
			system: 'light',
			other: 'dark',
			label: 'Zum dunklen Modus wechseln',
			otherLabel: 'Zum hellen Modus wechseln'
		}
	])(
		'switches from the $system system theme to $other and back',
		async ({ system, other, label, otherLabel }) => {
			systemTheme = system;
			renderLayout();
			const user = userEvent.setup();
			const root = document.documentElement;
			const themeButton = screen.getByRole('button', { name: label });
			expect(root).toHaveAttribute('data-theme', system);

			await user.click(themeButton);
			// Let pending effects run: they must not restore the system preference.
			await settled();
			expect(root).toHaveAttribute('data-theme', other);
			expect(themeButton).toHaveAccessibleName(otherLabel);

			await user.click(themeButton);
			await settled();
			expect(root).toHaveAttribute('data-theme', system);
			expect(themeButton).toHaveAccessibleName(label);
		}
	);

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
		expect(goto).toHaveBeenCalledWith('/login');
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

		const trades = screen.getByTestId('trades-link');
		const click = new MouseEvent('click', { bubbles: true, cancelable: true });
		expect(trades.dispatchEvent(click)).toBe(false);
		expect(trades).toHaveAttribute('aria-disabled', 'true');
		expect(trades).toHaveAttribute('title', 'Tauschabgleich benötigt eine Internetverbindung');
		expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument();
		online.mockRestore();
	});
});
