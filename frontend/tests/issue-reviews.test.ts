import { fromStore, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import IssueComments from '../src/lib/components/community/IssueComments.svelte';
import IssueRating from '../src/lib/components/community/IssueRating.svelte';
import type {
	IssueComment,
	IssueRating as Rating,
	PaginatedIssueComments
} from '../src/lib/api/issue-reviews';
import { settle } from './fixtures/reading';
import { stubDialogs } from './fixtures/dialog';
import { commentPage, issueComment, issueRating } from './fixtures/reviews';

const api = vi.hoisted(() => ({
	createIssueComment: vi.fn(),
	deleteIssueComment: vi.fn(),
	fetchIssueComments: vi.fn(),
	fetchIssueRating: vi.fn(),
	moderateIssueComment: vi.fn(),
	rateIssue: vi.fn(),
	updateIssueComment: vi.fn(),
	withdrawIssueRating: vi.fn()
}));
const reports = vi.hoisted(() => ({ reportComment: vi.fn() }));
const state = vi.hoisted(() => ({
	auth: { isAuthenticated: true, user: { role: 'user' } as { role: string } | null }
}));

vi.mock('#lib/api/issue-reviews.js', () => api);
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
	api.fetchIssueRating.mockResolvedValue(issueRating());
	api.fetchIssueComments.mockResolvedValue(commentPage());
});

describe('IssueRating', () => {
	const props = { issue_id: 42 };

	it.each([
		[issueRating(), 'Noch keine Bewertungen'],
		[issueRating({ count: 1, average: 5 }), '5,0 von 5 Sternen (1 Bewertung)'],
		[issueRating({ count: 12, average: 4.3 }), '4,3 von 5 Sternen (12 Bewertungen)']
	])('shows the average together with the number of ratings', async (rating, text) => {
		signIn(null);
		api.fetchIssueRating.mockResolvedValue(rating);
		render(IssueRating, { props });

		expect(await screen.findByTestId('issue-rating-summary')).toHaveTextContent(text);
		expect(screen.queryByRole('group', { name: 'Deine Bewertung' })).not.toBeInTheDocument();
	});

	it('saves, changes and withdraws the own rating', async () => {
		const user = userEvent.setup();
		render(IssueRating, { props });
		await screen.findByText('Wie gefällt dir dieses Heft?');
		expect(screen.queryByTestId('withdraw-issue-rating')).not.toBeInTheDocument();

		api.rateIssue.mockResolvedValue(issueRating({ count: 1, average: 4, my_score: 4 }));
		await user.click(screen.getByRole('button', { name: '4 Sterne' }));
		expect(api.rateIssue).toHaveBeenCalledExactlyOnceWith(42, 4);
		expect(await screen.findByText('Deine Bewertung: 4 von 5')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: '4 Sterne' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		expect(screen.getByRole('button', { name: '1 Stern' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
		expect(screen.getByTestId('issue-rating-message')).toHaveTextContent('Bewertung gespeichert.');

		api.withdrawIssueRating.mockResolvedValue(issueRating());
		await user.click(screen.getByTestId('withdraw-issue-rating'));
		expect(api.withdrawIssueRating).toHaveBeenCalledExactlyOnceWith(42);
		expect(await screen.findByText('Noch keine Bewertungen')).toBeInTheDocument();
	});

	it('keeps the stored rating after a failure and sends one request at a time', async () => {
		const pending = Promise.withResolvers<Rating>();
		api.fetchIssueRating.mockResolvedValue(issueRating({ count: 1, average: 2, my_score: 2 }));
		api.rateIssue.mockReturnValue(pending.promise);
		render(IssueRating, { props });
		await userEvent.click(await screen.findByRole('button', { name: '5 Sterne' }));
		await userEvent.click(screen.getByRole('button', { name: '1 Stern' }));
		pending.reject(new Error('Server error'));

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Bewertung konnte nicht gespeichert werden.'
		);
		expect(api.rateIssue).toHaveBeenCalledOnce();
		expect(screen.getByText('Deine Bewertung: 2 von 5')).toBeInTheDocument();
	});

	it.each(['resolve', 'reject'] as const)(
		'ignores a late answer (%s) that is older than the own change',
		async (outcome) => {
			const late = Promise.withResolvers<Rating>();
			render(IssueRating, { props });
			await screen.findByText('Wie gefällt dir dieses Heft?');
			online.set(false);
			await settle();
			api.fetchIssueRating.mockReturnValueOnce(late.promise);
			online.set(true);
			api.rateIssue.mockResolvedValue(issueRating({ count: 1, average: 4, my_score: 4 }));
			await userEvent.click(await screen.findByRole('button', { name: '4 Sterne' }));
			await screen.findByText('Deine Bewertung: 4 von 5');

			if (outcome === 'resolve') late.resolve(issueRating());
			else late.reject(new Error('Server error'));
			await settle();
			expect(api.fetchIssueRating).toHaveBeenCalledTimes(2);
			expect(screen.getByText('Deine Bewertung: 4 von 5')).toBeInTheDocument();
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		}
	);

	it('offers a retry after a failed request', async () => {
		api.fetchIssueRating.mockRejectedValueOnce(new Error('Server error'));
		api.fetchIssueRating.mockResolvedValueOnce(issueRating({ count: 3, average: 3 }));
		render(IssueRating, { props });
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Bewertungen konnten nicht geladen werden.'
		);

		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('issue-rating-summary')).toHaveTextContent('3 Bewertungen');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('explains that ratings need a connection', () => {
		online.set(false);
		render(IssueRating, { props });
		expect(screen.getByText('Bewertungen benötigen eine Internetverbindung.')).toBeInTheDocument();
		expect(api.fetchIssueRating).not.toHaveBeenCalled();
	});
});

describe('IssueComments', () => {
	const props = { issue_id: 42 };

	it('shows comments as text and names authors by the visibility of their profile', async () => {
		signIn(null);
		api.fetchIssueComments.mockResolvedValue(
			commentPage([
				issueComment({ id: 2, content: '<img src=x onerror=alert(1)>\n<b>fett</b>' }),
				issueComment({ id: 1, author: null, edited_at: '2026-12-26T11:30:00' })
			])
		);
		render(IssueComments, { props });

		const [named, anonymous] = await screen.findAllByTestId('issue-comment');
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
		expect(screen.getByRole('link', { name: 'Melde dich an' })).toHaveAttribute('href', '/login');
		expect(screen.queryByTestId('comment-input')).not.toBeInTheDocument();
		expect(screen.queryByTestId('delete-comment')).not.toBeInTheDocument();
	});

	it('publishes a trimmed comment and returns to the first page', async () => {
		api.createIssueComment.mockResolvedValue(issueComment({ is_mine: true }));
		api.fetchIssueComments.mockResolvedValueOnce(commentPage());
		api.fetchIssueComments.mockResolvedValue(commentPage([issueComment({ is_mine: true })]));
		render(IssueComments, { props });
		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();

		await userEvent.type(screen.getByLabelText('Dein Kommentar'), '  Spannend!  ');
		expect(screen.getByText('9/2000 Zeichen')).toBeInTheDocument();
		await userEvent.click(screen.getByTestId('publish-comment'));

		expect(await screen.findByTestId('issue-comment')).toHaveTextContent('(du)');
		expect(api.createIssueComment).toHaveBeenCalledExactlyOnceWith(
			42,
			'Spannend!',
			expect.stringMatching(/^[0-9a-f-]{36}$/)
		);
		expect(api.fetchIssueComments).toHaveBeenLastCalledWith(42, 1, 20);
		expect(screen.getByLabelText('Dein Kommentar')).toHaveValue('');
		expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar veröffentlicht.');
	});

	it('keeps the text after a failure and repeats it with the same key', async () => {
		api.createIssueComment.mockRejectedValueOnce(new Error('timeout'));
		api.createIssueComment.mockRejectedValueOnce(new Error('timeout'));
		api.createIssueComment.mockResolvedValue(issueComment());
		render(IssueComments, { props });
		const input = await screen.findByLabelText('Dein Kommentar');
		const publish = screen.getByTestId('publish-comment');

		await userEvent.click(publish);
		expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib einen Text ein.');
		expect(api.createIssueComment).not.toHaveBeenCalled();

		await userEvent.type(input, 'Erster Text');
		await userEvent.click(publish);
		expect(screen.getByRole('alert')).toHaveTextContent('Dein Text bleibt erhalten.');
		expect(input).toHaveValue('Erster Text');
		await userEvent.click(publish);
		await userEvent.type(input, ' geändert');
		await userEvent.click(publish);

		await waitFor(() => expect(input).toHaveValue(''));
		const keys = api.createIssueComment.mock.calls.map((call) => call[2]);
		expect(keys[1]).toBe(keys[0]);
		expect(keys[2]).not.toBe(keys[0]);
	});

	it('keeps text that is typed while a comment is being published', async () => {
		const pending = Promise.withResolvers<IssueComment>();
		api.createIssueComment.mockReturnValue(pending.promise);
		render(IssueComments, { props });
		const input = await screen.findByLabelText('Dein Kommentar');
		await userEvent.type(input, 'Erster');
		await userEvent.click(screen.getByTestId('publish-comment'));
		await userEvent.type(input, ' und zweiter');
		pending.resolve(issueComment({ content: 'Erster' }));

		await waitFor(() =>
			expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar veröffentlicht.')
		);
		expect(input).toHaveValue('Erster und zweiter');
	});

	it('edits the own comment and returns the focus', async () => {
		const own = issueComment({ is_mine: true });
		api.fetchIssueComments.mockResolvedValue(commentPage([own]));
		api.updateIssueComment.mockResolvedValue(own);
		render(IssueComments, { props });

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
		expect(api.updateIssueComment).toHaveBeenCalledExactlyOnceWith(1, 'Spannend! Sehr.');
		await waitFor(() =>
			expect(screen.getByTestId('comment-message')).toHaveTextContent('Kommentar geändert.')
		);
	});

	it('offers members only their own comments and admins the removal of others', async () => {
		api.fetchIssueComments.mockResolvedValue(
			commentPage([issueComment({ id: 2, is_mine: true }), issueComment({ id: 1 })])
		);
		const view = render(IssueComments, { props });
		await screen.findAllByTestId('issue-comment');
		expect(screen.getAllByTestId('delete-comment')).toHaveLength(1);
		vi.mocked(window.confirm).mockReturnValueOnce(false);
		await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
		expect(api.deleteIssueComment).not.toHaveBeenCalled();
		await userEvent.click(screen.getByRole('button', { name: 'Löschen' }));
		expect(api.deleteIssueComment).toHaveBeenCalledExactlyOnceWith(2);
		expect(screen.getByRole('heading', { name: /Kommentare/ })).toHaveFocus();
		await settle();
		view.unmount();

		signIn('admin');
		render(IssueComments, { props });
		await screen.findAllByTestId('issue-comment');
		expect(screen.getAllByTestId('edit-comment')).toHaveLength(1);
		api.moderateIssueComment.mockRejectedValueOnce(new Error('Server error'));
		await userEvent.click(screen.getByRole('button', { name: 'Als Admin entfernen' }));
		expect(api.moderateIssueComment).toHaveBeenCalledExactlyOnceWith(1);
		expect(screen.getByRole('alert')).toHaveTextContent('Kommentar konnte nicht gelöscht werden.');
		expect(api.deleteIssueComment).toHaveBeenCalledOnce();
	});

	it('reports the comment of another member and returns the focus', async () => {
		stubDialogs();
		api.fetchIssueComments.mockResolvedValue(
			commentPage([issueComment({ id: 2, is_mine: true }), issueComment({ id: 1 })])
		);
		render(IssueComments, { props });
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
		api.fetchIssueComments.mockResolvedValue(commentPage([issueComment()]));
		render(IssueComments, { props });
		await screen.findByTestId('issue-comment');
		expect(screen.queryByTestId('report-comment')).not.toBeInTheDocument();
	});

	it('deletes a comment only once when the button is pressed twice', async () => {
		const pending = Promise.withResolvers<void>();
		api.fetchIssueComments.mockResolvedValue(commentPage([issueComment({ is_mine: true })]));
		api.deleteIssueComment.mockReturnValue(pending.promise);
		render(IssueComments, { props });
		const button = await screen.findByTestId('delete-comment');
		await userEvent.click(button);
		await userEvent.click(button);
		api.fetchIssueComments.mockResolvedValue(commentPage());
		pending.resolve();

		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();
		expect(api.deleteIssueComment).toHaveBeenCalledExactlyOnceWith(1);
	});

	it.each(['resolve', 'reject'] as const)(
		'ignores a late list (%s) that is older than a new comment',
		async (outcome) => {
			const late = Promise.withResolvers<PaginatedIssueComments>();
			api.fetchIssueComments.mockReturnValueOnce(late.promise);
			api.fetchIssueComments.mockResolvedValueOnce(commentPage([issueComment()]));
			api.createIssueComment.mockResolvedValue(issueComment());
			render(IssueComments, { props });
			await userEvent.type(await screen.findByLabelText('Dein Kommentar'), 'Spannend!');
			await userEvent.click(screen.getByTestId('publish-comment'));
			await screen.findByTestId('issue-comment');

			if (outcome === 'resolve') late.resolve(commentPage());
			else late.reject(new Error('Server error'));
			await settle();
			expect(screen.getByTestId('issue-comment')).toHaveTextContent('Spannend!');
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		}
	);

	it('moves to the last page that still has comments', async () => {
		api.fetchIssueComments.mockImplementation(async (_issue: number, page: number) =>
			page > 2
				? commentPage([], { page, total: 40 })
				: commentPage([issueComment({ id: page })], { page, total: page === 1 ? 41 : 40 })
		);
		render(IssueComments, { props });
		await userEvent.click(await screen.findByRole('button', { name: 'Weiter' }));
		expect(await screen.findByText('Seite 2 von 2')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Weiter' })).toBeDisabled();

		api.fetchIssueComments.mockReset();
		api.fetchIssueComments.mockResolvedValueOnce(commentPage([], { page: 1, total: 20 }));
		api.fetchIssueComments.mockResolvedValueOnce(commentPage([issueComment()], { total: 20 }));
		await userEvent.click(screen.getByRole('button', { name: 'Zurück' }));
		await waitFor(() => expect(api.fetchIssueComments).toHaveBeenCalledTimes(2));
		expect(api.fetchIssueComments).toHaveBeenLastCalledWith(42, 1, 20);
	});

	it('offers a retry after a failed request and needs a connection', async () => {
		api.fetchIssueComments.mockRejectedValueOnce(new Error('Server error'));
		const view = render(IssueComments, { props });
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Kommentare konnten nicht geladen werden.'
		);
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('no-comments')).toBeInTheDocument();
		view.unmount();

		api.fetchIssueComments.mockClear();
		online.set(false);
		render(IssueComments, { props });
		expect(screen.getByText('Kommentare benötigen eine Internetverbindung.')).toBeInTheDocument();
		expect(screen.queryByTestId('comment-input')).not.toBeInTheDocument();
		expect(api.fetchIssueComments).not.toHaveBeenCalled();
	});
});
