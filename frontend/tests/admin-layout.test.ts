import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import AdminLayout from '../src/routes/admin/+layout.svelte';

const mockGetAuthState = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState()
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const mockWarnings = vi.hoisted(() => ({ count: 0, load: vi.fn() }));
vi.mock('#lib/stores/admin-warnings.svelte.js', () => ({
	getAdminWarnings: () => mockWarnings,
	loadAdminWarnings: mockWarnings.load
}));

const mockReports = vi.hoisted(() => ({ count: 0, load: vi.fn() }));
vi.mock('#lib/stores/admin-reports.svelte.js', () => ({
	getAdminReports: () => mockReports,
	loadAdminReports: mockReports.load
}));

vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/admin/series') } }));

import { goto } from '$app/navigation';

function renderAdminLayout() {
	const children = createRawSnippet(() => ({
		render: () => '<div data-testid="admin-child-content">Admin Content</div>'
	}));
	return render(AdminLayout, { props: { children } });
}

describe('Admin Layout', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('renders admin navigation and children when user is admin', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			isLoading: false,
			user: { id: 1, role: 'admin' }
		});

		renderAdminLayout();

		expect(screen.getByTestId('admin-nav-series')).toBeInTheDocument();
		expect(screen.getByTestId('admin-nav-import')).toBeInTheDocument();
		expect(screen.getByTestId('admin-child-content')).toBeInTheDocument();
	});

	it('has correct navigation links', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			isLoading: false,
			user: { id: 1, role: 'admin' }
		});

		renderAdminLayout();

		expect(screen.getByTestId('admin-nav-series')).toHaveAttribute('href', '/admin/series');
		expect(screen.getByTestId('admin-nav-import')).toHaveAttribute('href', '/admin/import');
		expect(screen.getByRole('link', { name: 'Tausche' })).toHaveAttribute('href', '/admin/trades');
		expect(screen.getByTestId('admin-nav-trades')).toBeInTheDocument();
	});

	it.each([
		[0, 'Hinweise'],
		[3, 'Hinweise (3)']
	])('shows %i open warnings in the navigation', (count, label) => {
		mockWarnings.count = count;
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			isLoading: false,
			user: { id: 1, role: 'admin' }
		});

		renderAdminLayout();

		const link = screen.getByRole('link', { name: label });
		expect(link).toHaveAttribute('href', '/admin/warnings');
		expect(mockWarnings.load).toHaveBeenCalledOnce();
	});

	it.each([
		[0, 'Meldungen'],
		[2, 'Meldungen (2)']
	])('shows %i open reports in the navigation', (count, label) => {
		mockReports.count = count;
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			isLoading: false,
			user: { id: 1, role: 'admin' }
		});

		renderAdminLayout();

		expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', '/admin/reports');
		expect(mockReports.load).toHaveBeenCalledOnce();
	});

	it('has accessible navigation landmark', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: true,
			isLoading: false,
			user: { id: 1, role: 'admin' }
		});

		renderAdminLayout();

		expect(screen.getByRole('navigation', { name: 'Admin-Navigation' })).toBeInTheDocument();
	});

	it('redirects to login when not authenticated', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			isAdmin: false,
			isLoading: false,
			user: null
		});

		window.history.replaceState({}, '', '/admin/warnings');
		renderAdminLayout();

		await waitFor(() => {
			expect(goto).toHaveBeenCalledWith('/login?return_to=%2Fadmin%2Fwarnings', { replace: true });
		});
		window.history.replaceState({}, '', '/');
	});

	it('redirects to home when authenticated but not admin', async () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: false,
			isLoading: false,
			user: { id: 1, role: 'user' }
		});

		renderAdminLayout();

		await waitFor(() => {
			expect(goto).toHaveBeenCalledWith('/');
		});
	});

	it('does not redirect while loading', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: false,
			isAdmin: false,
			isLoading: true,
			user: null
		});

		renderAdminLayout();

		expect(goto).not.toHaveBeenCalled();
	});

	it('does not render children when not admin', () => {
		mockGetAuthState.mockReturnValue({
			isAuthenticated: true,
			isAdmin: false,
			isLoading: false,
			user: { id: 1, role: 'user' }
		});

		renderAdminLayout();

		expect(screen.queryByTestId('admin-child-content')).not.toBeInTheDocument();
		expect(mockWarnings.load).not.toHaveBeenCalled();
		expect(mockReports.load).not.toHaveBeenCalled();
	});
});
