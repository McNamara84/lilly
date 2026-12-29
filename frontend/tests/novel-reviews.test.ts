import { fromStore, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import NovelComments from '../src/lib/components/community/NovelComments.svelte';
import NovelRating from '../src/lib/components/community/NovelRating.svelte';
import type {
	NovelComment,
	NovelRating as Rating,
	PaginatedNovelComments
} from '../src/lib/api/novel-reviews';
import { settle } from './fixtures/reading';
import { commentPage, novelComment, novelRating } from './fixtures/reviews';

const api = vi.hoisted(() => ({
	createNovelComment: vi.fn(),
	deleteNovelComment: vi.fn(),
	fetchNovelComments: vi.fn(),
	fetchNovelRating: vi.fn(),
	moderateNovelComment: vi.fn(),
	rateNovel: vi.fn(),
	updateNovelComment: vi.fn(),
	withdrawNovelRating: vi.fn()
}));
const reports = vi.hoisted(() => ({ reportComment: vi.fn() }));
const state = vi.hoisted(() => ({
	auth: { isAuthenticated: true, user: { role: 'user' } as { role: string } | null }
}));

vi.mock('#lib/api/novel-reviews.js', () => api);
vi.mock('#lib/api/reports.js', async (original) => ({
	...(await original<typeof import('#lib/api/reports.js')>()),
	...reports
}));
// Reactive, so that a restored connection reloads the data as in the app.
const online = writable(true);
const onlineState = fromStore(online);
vi.mock('#lib/offline/status.svelte.js', () => ({
	getOfflineStatus: () => ({
		get online() {
			return onlineState.current;
		}
	})
}));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => state.auth }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/issues/42') } }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

function signIn(role: 'user' | 'admin' | null) {
	state.auth = { isAuthenticated: role !== null, user: role ? { role } : null };
}

beforeEach(() => {
	vi.resetAllMocks();
	online.set(true);
	signIn('user');
	vi.spyOn(window, 'confirm').mockReturnValue(true);
	api.fetchNovelRating.mockResolvedValue(novelRating());
	api.fetchNovelComments.mockResolvedValue(commentPage());
});

describe('NovelRating', () => {
	const props = { novel_id: 42 };

	it.each([
		[novelRating(), 'Noch keine Bewertungen'],
		[novelRating({ count: 1, average: 5 }), '5,0 von 5 Sternen (1 Bewertung)'],
		[novelRating({ count: 12, average: 4.3 }), '4,3 von 5 Sternen (12 Bewertungen)']
	])('shows the average together with the number of ratings', async (rating, text) => {
		signIn(null);
		api.fetchNovelRating.mockResolvedValue(rating);
		render(NovelRating, { props });

		expect(await screen.findByTestId('novel-rating-summary')).toHaveTextContent(text);
		expect(screen.queryByRole('group', { name: 'Deine Bewertung' })).not.toBeInTheDocument();
	});

	it('saves, changes and withdraws the own rating', async () => {
		const user = userEvent.setup();
		render(NovelRating, { props });
		await screen.findByText('Wie gefällt dir dieser Roman?');
		expect(screen.queryByTestId('withdraw-novel-rating')).not.toBeInTheDocument();

		api.rateNovel.mockResolvedValue(novelRating({ count: 1, average: 4, my_score: 4 }));
		await user.click(screen.getByRole('button', { name: '4 Sterne' }));
		expect(api.rateNovel).toHaveBeenCalledExactlyOnceWith(42, 4);
		expect(await screen.findByText('Deine Bewertung: 4 von 5')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: '4 Sterne' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect(screen.getByRole('button', { name: '1 Stern' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		expect(screen.getByTestId('novel-rating-message')).toHaveTextContent('Bewertung gespeichert.');

		api.withdrawNovelRating.mockResolvedValue(novelRating());
		await user.click(screen.getByTestId('withdraw-novel-rating'));
		expect(api.withdrawNovelRating).toHaveBeenCalledExactlyOnceWith(42);
		expect(await screen.findByText('Noch keine Bewertungen')).toBeInTheDocument();
	});

	it('keeps the stored rating after a failure and sends one request at a time', async () => {
		const pending = Promise.withResolvers<Rating>();
		api.fetchNovelRating.mockResolvedValue(novelRating({ count: 1, average: 2, my_score: 2 }));
		api.rateNovel.mockReturnValue(pending.promise);
		render(NovelRating, { props });
		await userEvent.click(await screen.findByRole('button', { name: '5 Sterne' }));
		await userEvent.click(screen.getByRole('button', { name: '1 Stern' }));
		pending.reject(new Error('Server error'));

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Bewertung konnte nicht gespeichert werden.'
		);
		expect(api.rateNovel).toHaveBeenCalledOnce();
		expect(screen.getByText('Deine Bewertung: 2 von 5')).toBeInTheDocument();
	});

	it.each(['resolve', 'reject'] as const)(
		'ignores a late answer (%s) that is older than the own change',
		async (outcome) => {
			const late = Promise.withResolvers<Rating>();
			render(NovelRating, { props });
			await screen.findByText('Wie gefällt dir dieser Roman?');
			online.set(false);
			await settle();
			api.fetchNovelRating.mockReturnValueOnce(late.promise);
			online.set(true);
			api.rateNovel.mockResolvedValue(novelRating({ count: 1, average: 4, my_score: 4 }));
			await userEvent.click(await screen.findByRole('button', { name: '4 Sterne' }));
			await screen.findByText('Deine Bewertung: 4 von 5');

			if (outcome === 'resolve') late.resolve(novelRating());
			else late.reject(new Error('Server error'));
			await settle();
			expect(api.fetchNovelRating).toHaveBeenCalledTimes(2);
			expect(screen.getByText('Deine Bewertung: 4 von 5')).toBeInTheDocument();
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		}
	);

	it('offers a retry after a failed request', async () => {
		api.fetchNovelRating.mockRejectedValueOnce(new Error('Server error'));
		api.fetchNovelRating.mockResolvedValueOnce(novelRating({ count: 3, average: 3 }));
		render(NovelRating, { props });
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Bewertungen konnten nicht geladen werden.'
		);

		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('novel-rating-summary')).toHaveTextContent('3 Bewertungen');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('explains that ratings need a connection', () => {
		online.set(false);
		render(NovelRating, { props });
		expect(screen.getByText('Bewertungen benötigen eine Internetverbindung.')).toBeInTheDocument();
		expect(api.fetchNovelRating).not.toHaveBeenCalled();
	});
});

describe('NovelComments', () => {
	const props = { novel_id: 42 };

	it('shows comments as text and names authors by the visibility of their profile', async () => {
		signIn(null);
		api.fetchNovelComments.mockResolvedValue(
			commentPage([
				novelComment({ id: 2, content: '<img src=x onerror=alert(1)>\n<b>fett</b>' }),
				novelComment({ id: 1, author: null, edited_at: '2026-12-26T11:30:00' })
			])
		);
		render(NovelComments, { props });

		const [named, anonymous] = await screen.findAllByTestId('novel-comment');
		expect(within(named).getByTestId('comment-content').textContent).toBe(
			'<img src=x onerror=alert(1)>\n<b>fett</b>'
		);
		expect(document.querySelector('img, b')).toBeNull();
		expect(within(named).getByRole('link', { name: 'Mira Muster' })).toHaveAttribute(
			'href',
			'/users/7'
		);
		// API times are UTC, the tests run in Central European Time.
		expect(named).toHaveTextContent('26.12.2026, 11:00');
		expect(named).not.toHaveTextContent('bearbeitet');
		expect(anonymous).toHaveTextContent('Mitglied mit privatem Profil');
		expect(anonymous).toHaveTextContent('bearbeitet am 26.12.2026, 12:30');
		expect(within(anonymous).queryByRole('link')).not.toBeInTheDocument();

		expect(screen.getByRole('heading', { name: 'Kommentare (2)' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Melde dich an' })).toHaveAttribute(
			'href',
			'/login?return_to=%2Fissues%2F42'
		);
		expect(screen.queryByTestId('comment-input')).not.toBeInTheDocument();
		expect(screen.queryByTestId('delete-comment')).not.toBeInTheDocument();
	});

	it('publishes a trimmed comment and returns to the first page', async () => {
		api.createNovelComment.mockResolvedValue(novelComment({ is_mine: true }));
		api.fetchNovelComments.mockResolvedValueOnce(commentPage());
		api.fetchNovelComments.mockResolvedValue(commentPage([novelComment({ is_mine: true })]));
		render(NovelComments, { props });
		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();

		await userEvent.type(screen.getByLabelText('Dein Kommentar'), '  Spannend!  ');
		expect(screen.getByText('9/2000 Zeichen')).toBeInTheDocument();
		await userEvent.click(screen.getByTestId('publish-comment'));

		expect(await screen.findByTestId('novel-comment')).toHaveTextContent('(du)');
		expect(api.createNovelComment).toHaveBeenCalledExactlyOnceWith(
			42,
			'Spannend!',
			expect.stringMatching(/^[0-9a-f-]{36}$/)
		);
		expect(api.fetchNovelComments).toHaveBeenLastCalledWith(42, 1, 20, true);
		expect(screen.getByLabelText('Dein Kommentar')).toHaveValue('');
		expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar veröffentlicht.');
	});

	it('keeps the text after a failure and repeats it with the same key', async () => {
		api.createNovelComment.mockRejectedValueOnce(new Error('timeout'));
		api.createNovelComment.mockRejectedValueOnce(new Error('timeout'));
		api.createNovelComment.mockResolvedValue(novelComment());
		render(NovelComments, { props });
		const input = await screen.findByLabelText('Dein Kommentar');
		const publish = screen.getByTestId('publish-comment');

		await userEvent.click(publish);
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib einen Text ein.');
		expect(api.createNovelComment).not.toHaveBeenCalled();

		await userEvent.type(input, 'Erster Text');
		await userEvent.click(publish);
		expect(screen.getByRole('alert')).toHaveTextContent('Dein Text bleibt erhalten.');
		expect(input).toHaveValue('Erster Text');
		await userEvent.click(publish);
		await userEvent.type(input, ' geändert');
		await userEvent.click(publish);

		await waitFor(() => expect(input).toHaveValue(''));
		const keys = api.createNovelComment.mock.calls.map((call) => call[2]);
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).not.toBe(keys[0]);
	});

	it('keeps text that is typed while a comment is being published', async () => {
		const pending = Promise.withResolvers<NovelComment>();
		api.createNovelComment.mockReturnValue(pending.promise);
		render(NovelComments, { props });
		const input = await screen.findByLabelText('Dein Kommentar');
		await userEvent.type(input, 'Erster');
		await userEvent.click(screen.getByTestId('publish-comment'));
		await userEvent.type(input, ' und zweiter');
		pending.resolve(novelComment({ content: 'Erster' }));

		await waitFor(() =>
			expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar veröffentlicht.')
		);
		expect(input).toHaveValue('Erster und zweiter');
	});

	it('edits the own comment and returns the focus', async () => {
		const own = novelComment({ is_mine: true });
		api.fetchNovelComments.mockResolvedValue(commentPage([own]));
		api.updateNovelComment.mockResolvedValue(own);
		render(NovelComments, { props });

		await userEvent.click(await screen.findByTestId('edit-comment'));
		const input = screen.getByLabelText('Kommentar bearbeiten');
		expect(input).toHaveFocus();
		await userEvent.clear(input);
		await userEvent.click(screen.getByTestId('save-comment'));
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib einen Text ein.');
		await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
		expect(screen.getByTestId('edit-comment')).toHaveFocus();
		expect(screen.getByTestId('comment-content')).toHaveTextContent('Spannend!');

		await userEvent.click(screen.getByTestId('edit-comment'));
		await userEvent.type(screen.getByLabelText('Kommentar bearbeiten'), ' Sehr.');
		await userEvent.click(screen.getByTestId('save-comment'));
		expect(api.updateNovelComment).toHaveBeenCalledExactlyOnceWith(1, 'Spannend! Sehr.');
		await waitFor(() =>
			expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar geändert.')
		);
	});

	it('offers members only their own comments and admins the removal of others', async () => {
		api.fetchNovelComments.mockResolvedValue(
			commentPage([novelComment({ id: 2, is_mine: true }), novelComment({ id: 1 })])
		);
		const view = render(NovelComments, { props });
		await screen.findAllByTestId('novel-comment');
		expect(screen.getAllByTestId('delete-comment')).toHaveLength(1);
		vi.mocked(window.confirm).mockReturnValueOnce(false);
		await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
		expect(api.deleteNovelComment).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
		expect(api.deleteNovelComment).toHaveBeenCalledExactlyOnceWith(2);
		expect(screen.getByRole('heading', { name: /Kommentare/ })).toHaveFocus();
		await settle();
		view.unmount();

		signIn('admin');
		render(NovelComments, { props });
		await screen.findAllByTestId('novel-comment');
		expect(screen.getAllByTestId('edit-comment')).toHaveLength(1);
		api.moderateNovelComment.mockRejectedValueOnce(new Error('Server error'));
		await userEvent.click(screen.getByRole('button', { name: 'Als Admin entfernen' }));
		expect(api.moderateNovelComment).toHaveBeenCalledExactlyOnceWith(1);
		expect(screen.getByRole('alert')).toHaveTextContent('Kommentar konnte nicht gelöscht werden.');
		expect(api.deleteNovelComment).toHaveBeenCalledOnce();
	});

	it('reports the comment of another member and returns the focus', async () => {
		api.fetchNovelComments.mockResolvedValue(
			commentPage([novelComment({ id: 2, is_mine: true }), novelComment({ id: 1 })])
		);
		render(NovelComments, { props });
		const trigger = await screen.findByRole('button', { name: 'Melden' });
		await userEvent.click(trigger);
		await userEvent.click(screen.getByTestId('report-cancel'));
		expect(screen.queryByTestId('report-dialog')).not.toBeInTheDocument();
		await waitFor(() => expect(trigger).toHaveFocus());

		await userEvent.click(trigger);
		const dialog = within(screen.getByRole('dialog', { name: 'Kommentar melden' }));
		await userEvent.click(dialog.getByLabelText('Werbung oder Spam'));
		await userEvent.click(dialog.getByTestId('report-submit'));
		expect(reports.reportComment).toHaveBeenCalledExactlyOnceWith(1, 'spam', null);
		await userEvent.click(await dialog.findByTestId('report-close'));
		await waitFor(() => expect(screen.getByTestId('comment-reported')).toHaveFocus());
		expect(screen.queryByTestId('report-comment')).not.toBeInTheDocument();
	});

	it.each(['admin', null] as const)('offers no report to %s', async (role) => {
		signIn(role);
		api.fetchNovelComments.mockResolvedValue(commentPage([novelComment()]));
		render(NovelComments, { props });
		await screen.findByTestId('novel-comment');
		expect(screen.queryByTestId('report-comment')).not.toBeInTheDocument();
	});

	it('deletes a comment only once when the button is pressed twice', async () => {
		const pending = Promise.withResolvers<void>();
		api.fetchNovelComments.mockResolvedValue(commentPage([novelComment({ is_mine: true })]));
		api.deleteNovelComment.mockReturnValue(pending.promise);
		render(NovelComments, { props });
		const button = await screen.findByTestId('delete-comment');
		await userEvent.click(button);
		await userEvent.click(button);
		api.fetchNovelComments.mockResolvedValue(commentPage());
		pending.resolve();

		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();
		expect(api.deleteNovelComment).toHaveBeenCalledExactlyOnceWith(1);
	});

	it.each(['resolve', 'reject'] as const)(
		'ignores a late list (%s) that is older than a new comment',
		async (outcome) => {
			const late = Promise.withResolvers<PaginatedNovelComments>();
			api.fetchNovelComments.mockReturnValueOnce(late.promise);
			api.fetchNovelComments.mockResolvedValueOnce(commentPage([novelComment()]));
			api.createNovelComment.mockResolvedValue(novelComment());
			render(NovelComments, { props });
			await userEvent.type(await screen.findByLabelText('Dein Kommentar'), 'Spannend!');
			await userEvent.click(screen.getByTestId('publish-comment'));
			await screen.findByTestId('novel-comment');

			if (outcome === 'resolve') late.resolve(commentPage());
			else late.reject(new Error('Server error'));
			await settle();
			expect(screen.getByTestId('novel-comment')).toHaveTextContent('Spannend!');
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		}
	);

	it('moves to the last page that still has comments', async () => {
		api.fetchNovelComments.mockImplementation(async (_novel: number, page: number) =>
			page > 2
				? commentPage([], { page, total: 40 })
				: commentPage([novelComment({ id: page })], { page, total: page === 1 ? 41 : 40 })
		);
		render(NovelComments, { props });
		await userEvent.click(await screen.findByRole('button', { name: 'Weiter' }));
		expect(await screen.findByText('Seite 2 von 2')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Weiter' })).toBeDisabled();

		api.fetchNovelComments.mockReset();
		api.fetchNovelComments.mockResolvedValueOnce(commentPage([], { page: 1, total: 20 }));
		api.fetchNovelComments.mockResolvedValueOnce(commentPage([novelComment()], { total: 20 }));
		await userEvent.click(screen.getByRole('button', { name: 'Zurück' }));
		await waitFor(() => expect(api.fetchNovelComments).toHaveBeenCalledTimes(2));
		expect(api.fetchNovelComments).toHaveBeenLastCalledWith(42, 1, 20, true);
	});

	it('offers a retry after a failed request and needs a connection', async () => {
		api.fetchNovelComments.mockRejectedValueOnce(new Error('Server error'));
		const view = render(NovelComments, { props });
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Kommentare konnten nicht geladen werden.'
		);
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();
		view.unmount();

		api.fetchNovelComments.mockClear();
		online.set(false);
		render(NovelComments, { props });
		expect(screen.getByText('Kommentare benötigen eine Internetverbindung.')).toBeInTheDocument();
		expect(screen.queryByTestId('comment-input')).not.toBeInTheDocument();
		expect(api.fetchNovelComments).not.toHaveBeenCalled();
	});
});
