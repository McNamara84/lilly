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
	fetchTrade: vi.fn(),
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
vi.mock('#lib/api/trades.js', () => ({
	fetchTrade: (...args: unknown[]) => mocks.fetchTrade(...args)
}));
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

	it('opens the two issues of the linked trade and keeps the conversation usable if the preview fails', async () => {
		const issue = { issue_id: 54, series_name: 'Maddrax', issue_number: 3, title: 'Drei' };
		mocks.fetchMessages
			.mockResolvedValueOnce({ data: [], trade_id: 8 })
			.mockResolvedValueOnce({ data: [], trade_id: 9 });
		mocks.fetchTrade
			.mockResolvedValueOnce({
				id: 8,
				thread_id: 12,
				my_offers: [issue],
				partner_offers: [{ ...issue, issue_id: 51, issue_number: 4 }],
				partner: { display_name: 'Mira', location: 'Kiel' }
			})
			.mockRejectedValueOnce(new Error('offline'));
		render(MessageDetailPage);
		expect(await screen.findByRole('heading', { name: 'Mira' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Maddrax #3' })).toHaveAttribute('href', '/issues/54');
		expect(screen.getByRole('link', { name: 'Maddrax #4' })).toHaveAttribute('href', '/issues/51');
		expect(screen.getByRole('link', { name: 'Tausch ansehen' })).toHaveAttribute(
			'href',
			'/trades/8'
		);
		mockPage.set({ params: { id: '13' } });
		await waitFor(() =>
			expect(screen.getByRole('link', { name: 'Tausch ansehen' })).toHaveAttribute(
				'href',
				'/trades/9'
			)
		);
		expect(screen.queryByText('Mira')).toBeNull();
		expect(screen.getByLabelText('Nachricht')).toBeEnabled();
	});
	it('ignores a trade id arriving after switching conversations', async () => {
		const slow = Promise.withResolvers<{ data: never[]; trade_id: number }>();
		mocks.fetchMessages
			.mockReturnValueOnce(slow.promise)
			.mockResolvedValueOnce({ data: [], trade_id: 42 });
		mocks.fetchTrade.mockRejectedValue(new Error('Preview unavailable'));
		render(MessageDetailPage);
		await waitFor(() => expect(mocks.fetchMessages).toHaveBeenCalledWith(12, { limit: 100 }));
		mockPage.set({ params: { id: '13' } });
		const link = await screen.findByRole('link', { name: 'Tausch ansehen' });
		slow.resolve({ data: [], trade_id: 12 });
		await slow.promise;
		await waitFor(() => expect(link).toHaveAttribute('href', '/trades/42'));
		expect(mocks.fetchTrade).toHaveBeenCalledTimes(1);
	});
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
