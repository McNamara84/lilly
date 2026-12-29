import { fromStore, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { ApiError } from '#lib/errors/index.js';
import MessageDetailPage from '../src/routes/messages/[id]/+page.svelte';

const mockPage = writable({ params: { id: '12' } });
const pageState = fromStore(mockPage);
const mocks = vi.hoisted(() => ({
	getAuthState: vi.fn(),
	fetchMessages: vi.fn(),
	markThreadRead: vi.fn(),
	sendMessage: vi.fn(),
	goto: vi.fn()
}));

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));
vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => mocks.goto(...args) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mocks.getAuthState() }));
vi.mock('#lib/api/messages.js', () => ({
	fetchMessages: (...args: unknown[]) => mocks.fetchMessages(...args),
	markThreadRead: (...args: unknown[]) => mocks.markThreadRead(...args),
	sendMessage: (...args: unknown[]) => mocks.sendMessage(...args)
}));

function authState() {
	return {
		isAuthenticated: true,
		isLoading: false,
		user: {
			id: 1,
			email: 'collector@example.com',
			display_name: 'Sammler',
			email_verified: true,
			role: 'user' as const
		}
	};
}

describe('Message detail page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set({ params: { id: '12' } });
		mocks.getAuthState.mockReturnValue(authState());
		mocks.fetchMessages.mockResolvedValue({ data: [], next_before_id: null });
		mocks.markThreadRead.mockResolvedValue(undefined);
	});

	it('renders the selected thread and links back to the inbox', async () => {
		const view = render(MessageDetailPage);

		await waitFor(() => expect(screen.getByTestId('message-thread')).toBeInTheDocument());
		expect(mocks.fetchMessages).toHaveBeenCalledWith(12, { limit: 100 });
		expect(screen.getByRole('link', { name: '← Zurück zu Nachrichten' })).toHaveAttribute(
			'href',
			'/messages'
		);
		view.unmount();
	});

	it.each(['999', 'invalid', '0', '1.5', '4294967296'])(
		'explains that there is no thread "%s"',
		async (id) => {
			mocks.fetchMessages.mockRejectedValue(new ApiError(404, { code: 'not_found' }));
			mockPage.set({ params: { id } });
			render(MessageDetailPage);

			expect(await screen.findByTestId('thread-not-found')).toHaveTextContent(
				'Diese Unterhaltung gibt es nicht, oder du bist nicht daran beteiligt.'
			);
			expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
			expect(document.title).toBe('Unterhaltung nicht gefunden – LILLY');
			expect(screen.queryByTestId('message-thread')).not.toBeInTheDocument();
			expect(screen.queryByText(/Noch keine Nachrichten/)).not.toBeInTheDocument();
			expect(mocks.fetchMessages).toHaveBeenCalledTimes(id === '999' ? 1 : 0);
		}
	);

	it('starts over with another thread', async () => {
		mocks.fetchMessages.mockRejectedValueOnce(new ApiError(404, { code: 'not_found' }));
		mockPage.set({ params: { id: '999' } });
		render(MessageDetailPage);
		await screen.findByTestId('thread-not-found');
		mockPage.set({ params: { id: '12' } });
		await userEvent.type(await screen.findByLabelText('Nachricht'), 'Nur für 12');
		expect(document.title).toBe('Unterhaltung – LILLY');

		mockPage.set({ params: { id: '13' } });
		await waitFor(() => expect(mocks.fetchMessages).toHaveBeenLastCalledWith(13, { limit: 100 }));
		expect(await screen.findByLabelText('Nachricht')).toHaveValue('');
	});

	it('redirects unauthenticated users to login', async () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		const view = render(MessageDetailPage);

		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(screen.queryByTestId('message-thread')).not.toBeInTheDocument();
		expect(mocks.fetchMessages).not.toHaveBeenCalled();
		view.unmount();
	});

	it('shows an authentication loading state without requesting the thread', () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });
		const view = render(MessageDetailPage);

		expect(screen.getByTestId('message-auth-loading')).toHaveTextContent('Anmeldung wird geprüft');
		expect(screen.queryByTestId('message-thread')).not.toBeInTheDocument();
		expect(mocks.fetchMessages).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		view.unmount();
	});
});
