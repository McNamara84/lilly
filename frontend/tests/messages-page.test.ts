import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor } from '@testing-library/svelte';
import MessagesPage from '../src/routes/messages/+page.svelte';

const mocks = vi.hoisted(() => ({
	getAuthState: vi.fn(),
	fetchTrade: vi.fn(),
	fetchMessageThreads: vi.fn(),
	goto: vi.fn()
}));

vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => mocks.getAuthState() }));
vi.mock('#lib/api/trades.js', () => ({
	fetchTrade: (...args: unknown[]) => mocks.fetchTrade(...args)
}));
vi.mock('#lib/api/messages.js', () => ({
	fetchMessageThreads: (...args: unknown[]) => mocks.fetchMessageThreads(...args)
}));
vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => mocks.goto(...args) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const thread = {
	id: 12,
	trade_id: 8,
	trade_status: 'proposed',
	partner: { id: 2, display_name: 'Mira', avatar_path: null, location: null },
	last_message: 'Versand als BüWa?',
	last_message_at: '2026-08-10T08:00:00Z',
	unread_count: 2,
	updated_at: '2026-08-10T08:00:00Z'
};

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

describe('Messages page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.fetchTrade.mockRejectedValue(new Error('No preview'));
		mocks.getAuthState.mockReturnValue(authState());
		mocks.fetchMessageThreads.mockResolvedValue({
			data: [thread],
			page: 1,
			per_page: 100,
			total: 1
		});
	});

	it('lists trade conversations with previews and unread counts', async () => {
		render(MessagesPage);

		await waitFor(() => expect(screen.getByTestId('message-thread-list')).toBeInTheDocument());
		expect(mocks.fetchMessageThreads).toHaveBeenCalledWith({ per_page: 100 });
		expect(screen.getByText('Mira')).toBeInTheDocument();
		expect(screen.getByText('Versand als BüWa?')).toBeInTheDocument();
		expect(screen.getByText('2')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: /Mira/ })).toHaveAttribute('href', '/messages/12');
	});

	it('previews only the most recent trade and links to the agreement', async () => {
		mocks.fetchMessageThreads.mockResolvedValueOnce({
			data: [thread, { ...thread, id: 13, trade_id: 10 }]
		});
		mocks.fetchTrade.mockResolvedValueOnce({
			thread_id: 12,
			my_offers: [],
			partner_offers: [
				{
					title: 'Heft',
					issue_number: 3,
					series_name: 'Maddrax',
					cover_local_path: '/example.webp'
				}
			]
		});
		render(MessagesPage);
		expect(await screen.findByText('Maddrax 3')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Tausch ansehen' })).toHaveAttribute(
			'href',
			'/trades/8'
		);
		expect(mocks.fetchTrade).toHaveBeenCalledTimes(1);
	});

	it.each([
		['accepted', 'Vereinbart'],
		['completed', 'Abgeschlossen'],
		['cancelled', 'Abgebrochen']
	])(
		'shows the %s status and shared location even without a preview',
		async (trade_status, label) => {
			mocks.fetchMessageThreads.mockResolvedValueOnce({
				data: [{ ...thread, trade_status, partner: { ...thread.partner, location: 'Hannover' } }]
			});
			render(MessagesPage);
			expect(await screen.findByText(label)).toBeInTheDocument();
			expect(screen.getByRole('link', { name: /Mira/ })).toHaveTextContent('Hannover');
		}
	);

	it('uses the offered cover and full catalogue name if the other side has no cover to preview', async () => {
		mocks.fetchTrade.mockResolvedValueOnce({
			thread_id: thread.id,
			my_offers: [
				{
					title: 'Band',
					issue_number: 4,
					series_name: 'Weitere Serie',
					cover_local_path: '/media/4.webp'
				}
			],
			partner_offers: []
		});
		render(MessagesPage);
		expect(await screen.findByText('Weitere Serie 4')).toBeInTheDocument();
		expect(screen.getByAltText('Cover von #4: Band')).toHaveAttribute('src', '/media/4.webp');
	});

	it('never attaches a preview from another conversation', async () => {
		mocks.fetchTrade.mockResolvedValueOnce({
			thread_id: 13,
			my_offers: [],
			partner_offers: [
				{
					title: 'Band',
					issue_number: 4,
					series_name: 'Maddrax',
					cover_local_path: '/media/4.webp'
				}
			]
		});
		render(MessagesPage);
		await waitFor(() =>
			expect(mocks.fetchTrade).toHaveBeenCalledWith(thread.trade_id, expect.any(AbortSignal))
		);
		expect(screen.queryByText('Maddrax 4')).toBeNull();
		expect(screen.getByText(thread.last_message)).toBeInTheDocument();
	});

	it('renders empty and error states', async () => {
		mocks.fetchMessageThreads.mockResolvedValueOnce({ data: [], page: 1, per_page: 100, total: 0 });
		const empty = render(MessagesPage);
		await waitFor(() => expect(screen.getByText('Noch keine Unterhaltungen.')).toBeInTheDocument());
		empty.unmount();

		mocks.fetchMessageThreads.mockRejectedValueOnce('offline');
		render(MessagesPage);
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'Die Nachrichten konnten nicht geladen werden.'
			)
		);
	});

	it('redirects unauthenticated users without loading the inbox', async () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: false, user: null });
		render(MessagesPage);

		await waitFor(() => expect(mocks.goto).toHaveBeenCalledWith('/login', { replace: true }));
		expect(mocks.fetchMessageThreads).not.toHaveBeenCalled();
	});

	it('waits for authentication initialization before loading or redirecting', () => {
		mocks.getAuthState.mockReturnValue({ isAuthenticated: false, isLoading: true, user: null });
		const view = render(MessagesPage);

		expect(screen.getByText('Nachrichten werden geladen …')).toBeInTheDocument();
		expect(mocks.fetchMessageThreads).not.toHaveBeenCalled();
		expect(mocks.goto).not.toHaveBeenCalled();
		view.unmount();
	});

	it('shows the loading state while the inbox request is pending', () => {
		mocks.fetchMessageThreads.mockReturnValue(new Promise(() => {}));
		const view = render(MessagesPage);

		expect(screen.getByText('Nachrichten werden geladen …')).toBeInTheDocument();
		view.unmount();
	});

	it('renders threads without messages or unread entries', async () => {
		mocks.fetchMessageThreads.mockResolvedValue({
			data: [
				{
					...thread,
					last_message: null,
					last_message_at: null,
					unread_count: 0,
					updated_at: '2026-08-10T22:30:00'
				}
			],
			page: 1,
			per_page: 100,
			total: 1
		});
		const view = render(MessagesPage);

		await waitFor(() => expect(screen.getByText('Noch keine Nachricht')).toBeInTheDocument());
		expect(screen.queryByText('0')).not.toBeInTheDocument();
		expect(screen.getByText('11.8.2026')).toBeInTheDocument();
		view.unmount();
	});

	it('shows a typed inbox error', async () => {
		mocks.fetchMessageThreads.mockRejectedValueOnce(new UserError('Postfach gesperrt'));
		const view = render(MessagesPage);

		await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Postfach gesperrt'));
		view.unmount();
	});
});
