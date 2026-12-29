import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import SharedListPage from '../src/routes/shared/[token]/+page.svelte';
import { secondSkulls } from './fixtures/editions';

const mocks = vi.hoisted(() => ({
	setToken: (() => {}) as (token: string | undefined) => void,
	fetchSharedList: vi.fn()
}));

vi.mock('$app/state', async () => {
	const { SvelteMap } = await import('svelte/reactivity');
	const params = new SvelteMap<string, string | undefined>();
	mocks.setToken = (token) => params.set('token', token);
	return {
		page: {
			params: {
				get token() {
					return params.get('token');
				}
			}
		}
	};
});
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));
vi.mock('#lib/api/list-shares.js', () => ({
	fetchSharedList: (...args: unknown[]) => mocks.fetchSharedList(...args)
}));

const entry = {
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_local_path: '/covers/42.jpg',
	edition: secondSkulls.edition,
	edition_specified: true,
	condition_grade: 'Z2',
	copies: 2
};

function sharedList(overrides: Record<string, unknown> = {}) {
	return {
		list_type: 'trade',
		owner: { id: 7, display_name: 'Sammlerin' },
		show_edition: true,
		show_condition: true,
		data: [entry],
		page: 1,
		per_page: 60,
		total: 1,
		...overrides
	};
}

describe('shared list page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.setToken('secret');
		mocks.fetchSharedList.mockResolvedValue(sharedList());
	});

	it('shows the published details of a trade list', async () => {
		render(SharedListPage);

		const item = await screen.findByTestId('shared-list-entry');
		expect(mocks.fetchSharedList).toHaveBeenCalledWith('secret', 1, 60);
		expect(screen.getByTestId('shared-list-heading')).toHaveTextContent(
			'Tauschliste von Sammlerin'
		);
		expect(item).toHaveTextContent('Maddrax #42');
		expect(within(item).getByRole('link', { name: 'Dunkle Zukunft' })).toHaveAttribute(
			'href',
			'/issues/42'
		);
		expect(item).toHaveTextContent('2. Auflage');
		expect(item).toHaveTextContent('Zustand: Z2 – Gut erhalten');
		expect(item).toHaveTextContent('2 Exemplare');
		expect(screen.getByRole('link', { name: 'Profil ansehen' })).toHaveAttribute(
			'href',
			'/users/7'
		);
		expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
			'content',
			'noindex'
		);
	});

	it('omits the owner and details that are not published', async () => {
		mocks.fetchSharedList.mockResolvedValue(
			sharedList({
				list_type: 'wanted',
				owner: null,
				data: [
					{ ...entry, edition: null, edition_specified: null, condition_grade: null, copies: 1 }
				]
			})
		);
		render(SharedListPage);

		const item = await screen.findByTestId('shared-list-entry');
		expect(screen.getByTestId('shared-list-heading')).toHaveTextContent(/^Wunschliste$/);
		expect(screen.queryByRole('link', { name: 'Profil ansehen' })).not.toBeInTheDocument();
		for (const label of ['Auflage', 'Zustand', 'Exemplare']) {
			expect(item).not.toHaveTextContent(label);
		}
	});

	it.each([
		['trade', 'Auflage unbekannt'],
		['wanted', 'Jede Auflage']
	])('tells an uncertain edition in a %s list apart from a certain one', async (type, label) => {
		mocks.fetchSharedList.mockResolvedValue(
			sharedList({
				list_type: type,
				data: [entry, { ...entry, edition_specified: false }],
				total: 2
			})
		);
		render(SharedListPage);

		const items = await screen.findAllByTestId('shared-list-entry');
		expect(items).toHaveLength(2);
		expect(items[0]).toHaveTextContent('2. Auflage');
		expect(items[1]).toHaveTextContent(label);
	});

	it('explains empty lists and links that no longer work', async () => {
		mocks.fetchSharedList.mockResolvedValueOnce(sharedList({ data: [], total: 0 }));
		const emptyList = render(SharedListPage);
		expect(await screen.findByTestId('shared-list-empty')).toBeInTheDocument();
		emptyList.unmount();

		mocks.setToken(undefined);
		mocks.fetchSharedList.mockResolvedValueOnce(null);
		render(SharedListPage);
		expect(await screen.findByTestId('shared-list-not-found')).toHaveTextContent(
			'Dieser Link ist ungültig oder die Liste wird nicht mehr geteilt.'
		);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Liste nicht gefunden');
		expect(document.title).toBe('Liste nicht gefunden – LILLY');
	});

	it.each([
		[new UserError('Zu viele Anfragen'), 'Zu viele Anfragen'],
		['offline', 'Die Liste konnte nicht geladen werden.']
	])('reports failures and loads again on request', async (cause, expected) => {
		mocks.fetchSharedList.mockRejectedValueOnce(cause);
		render(SharedListPage);
		expect(screen.getByTestId('shared-list-loading')).toBeInTheDocument();
		expect(await screen.findByRole('alert')).toHaveTextContent(expected);

		await userEvent.setup().click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('shared-list-entry')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('pages through long lists', async () => {
		mocks.fetchSharedList.mockImplementation(async (_token: string, number: number) =>
			sharedList({ data: [{ ...entry, title: `Heft auf Seite ${number}` }], total: 61 })
		);
		render(SharedListPage);
		const user = userEvent.setup();
		await screen.findByText('Seite 1 von 2');
		expect(screen.getByRole('button', { name: 'Zurück' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Weiter' }));
		expect(await screen.findByText('Heft auf Seite 2')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Weiter' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Zurück' }));
		expect(await screen.findByText('Heft auf Seite 1')).toBeInTheDocument();
	});

	it('asks for the same page again after a failure', async () => {
		mocks.fetchSharedList
			.mockResolvedValueOnce(sharedList({ total: 61 }))
			.mockRejectedValueOnce(new UserError('Zu viele Anfragen'))
			.mockResolvedValueOnce(sharedList({ total: 61, page: 2 }));
		render(SharedListPage);
		await userEvent.click(await screen.findByRole('button', { name: 'Weiter' }));
		await userEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByText('Seite 2 von 2')).toBeInTheDocument();
		expect(mocks.fetchSharedList).toHaveBeenLastCalledWith('secret', 2, 60);
	});

	it('returns to the previous page when the last one disappeared', async () => {
		mocks.fetchSharedList.mockResolvedValueOnce(sharedList({ total: 61 }));
		mocks.fetchSharedList.mockResolvedValueOnce(sharedList({ data: [], total: 1 }));
		render(SharedListPage);
		await userEvent.setup().click(await screen.findByRole('button', { name: 'Weiter' }));

		await waitFor(() =>
			expect(screen.queryByTestId('shared-list-pagination')).not.toBeInTheDocument()
		);
		expect(mocks.fetchSharedList).toHaveBeenLastCalledWith('secret', 1, 60);
		expect(screen.getByTestId('shared-list-entry')).toBeInTheDocument();
	});

	it('blocks paging while a page is loading', async () => {
		mocks.fetchSharedList.mockResolvedValueOnce(sharedList({ total: 121 }));
		mocks.fetchSharedList.mockReturnValue(new Promise(() => {}));
		render(SharedListPage);
		await userEvent.setup().click(await screen.findByRole('button', { name: 'Weiter' }));

		expect(screen.getByTestId('shared-list-entries')).toHaveAttribute('aria-busy', 'true');
		expect(screen.getByRole('button', { name: 'Weiter' })).toBeDisabled();
	});

	it('ignores late answers of another link', async () => {
		const pending: Record<string, { resolve: (v: unknown) => void; reject: (c: unknown) => void }> =
			{};
		mocks.fetchSharedList.mockImplementation(
			(token: string) =>
				new Promise((resolve, reject) => {
					pending[token] = { resolve, reject };
				})
		);
		render(SharedListPage);
		await waitFor(() => expect(pending).toHaveProperty('secret'));
		mocks.setToken('second');
		await waitFor(() => expect(pending).toHaveProperty('second'));
		mocks.setToken('third');
		await waitFor(() => expect(pending).toHaveProperty('third'));

		pending.secret.resolve(sharedList());
		pending.second.reject(new Error('late failure'));
		await Promise.resolve();
		expect(screen.getByTestId('shared-list-loading')).toBeInTheDocument();
		pending.third.resolve(sharedList({ owner: null }));

		expect(await screen.findByTestId('shared-list-entry')).toBeInTheDocument();
		expect(screen.getByTestId('shared-list-heading')).toHaveTextContent(/^Tauschliste$/);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});
