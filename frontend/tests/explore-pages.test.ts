import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { createRawSnippet } from 'svelte';
import ExploreLayout from '../src/routes/explore/+layout.svelte';
import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
import ExplorePage from '../src/routes/explore/+page.svelte';
import StatisticsPage from '../src/routes/explore/statistics/+page.svelte';
import { noRatings } from './fixtures/ratings';

const mocks = vi.hoisted(() => ({
	setUrl: (() => {}) as (path: string) => void,
	goto: vi.fn(),
	getAuthState: vi.fn(() => ({ isAuthenticated: false })),
	fetchSeries: vi.fn(),
	fetchCollectors: vi.fn(),
	fetchCommunityStatistics: vi.fn()
}));

vi.mock('$app/state', async () => {
	const { SvelteURL } = await import('svelte/reactivity');
	const url = new SvelteURL('http://localhost/explore');
	mocks.setUrl = (path) => (url.href = new URL(path, 'http://localhost').href);
	return { page: { url } };
});
vi.mock('$app/navigation', () => ({ goto: (...args: unknown[]) => mocks.goto(...args) }));
vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));
vi.mock('#lib/offline/status.svelte.js', () => ({ getOfflineStatus: () => ({ online: true }) }));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: mocks.getAuthState }));
vi.mock('#lib/api/series.js', () => ({
	fetchSeries: mocks.fetchSeries,
	fetchSeriesIssues: vi.fn(async () => ({ data: [] }))
}));
vi.mock('#lib/api/community.js', () => ({
	fetchCollectors: (...args: unknown[]) => mocks.fetchCollectors(...args),
	fetchCommunityStatistics: () => mocks.fetchCommunityStatistics()
}));

const collector = {
	id: 7,
	display_name: 'Mira Muster',
	avatar_url: null,
	location: 'Köln',
	issue_count: 1234,
	rating_summary: noRatings
};

function collectors(overrides: Record<string, unknown> = {}) {
	return { data: [collector], page: 1, per_page: 24, total: 1, ...overrides };
}

describe('explore navigation', () => {
	it.each([
		['/explore', 'Sammlungen'],
		['/explore/statistics/', 'Statistik'],
		['/series', 'Serien'],
		['/series/maddrax', 'Serien']
	])('marks the current page for %s', (path, label) => {
		mocks.setUrl(path);
		render(ExploreNavigation);

		expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent(label);
		const links = screen.getAllByRole('link');
		expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([
			['Sammlungen', '/explore'],
			['Serien', '/series'],
			['Statistik', '/explore/statistics']
		]);
	});

	it('keeps navigation but removes the community label on the fictional profile', async () => {
		mocks.setUrl('/explore');
		render(ExploreLayout, {
			props: { children: createRawSnippet(() => ({ render: () => '<p>Inhalt</p>' })) }
		});

		expect(screen.getByRole('navigation', { name: 'Entdecken' })).toBeInTheDocument();
		expect(screen.getByText('Inhalt')).toBeInTheDocument();
		expect(screen.getByText('Sammlergemeinschaft')).toBeInTheDocument();
		mocks.setUrl('/explore/example');
		await waitFor(() => expect(screen.queryByText('Sammlergemeinschaft')).toBeNull());
		expect(screen.getByRole('navigation', { name: 'Entdecken' })).toBeInTheDocument();
	});
});

describe('public collectors page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.setUrl('/explore');
		// The real navigation changes the address, which loads the list again.
		mocks.goto.mockImplementation(async (path: string) => mocks.setUrl(path));
		mocks.fetchCollectors.mockResolvedValue(collectors());
	});

	it('shows members the two main series alongside public collections', async () => {
		mocks.getAuthState.mockReturnValueOnce({ isAuthenticated: true });
		mocks.fetchSeries.mockResolvedValueOnce([
			{ slug: 'maddrax-extra', name: 'Maddrax – Miniserie' },
			{ slug: 'maddrax', name: 'Maddrax – Die dunkle Zukunft der Erde' },
			{ slug: 'sinclair', name: 'Geisterjäger John Sinclair' }
		]);
		render(ExplorePage);
		await screen.findByTestId('collector-card');
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Entdecken');
		expect(
			screen.getByRole('heading', { level: 2, name: 'Öffentliche Sammlungen' })
		).toBeInTheDocument();
		expect(screen.getAllByTestId('series-card').map((card) => card.getAttribute('href'))).toEqual([
			'/series/sinclair',
			'/series/maddrax'
		]);
	});

	it('clears the name filter and returns to the first page without losing the sort order', async () => {
		mocks.setUrl('/explore?q=Mira&sort=display_name&page=2');
		mocks.fetchCollectors.mockResolvedValue(collectors({ total: 28 }));
		render(ExplorePage);
		await screen.findByTestId('collector-card');
		await userEvent.click(screen.getByRole('button', { name: 'Suche löschen' }));
		expect(mocks.goto).toHaveBeenLastCalledWith('/explore?sort=display_name', {
			replace: false,
			reset: false
		});
		expect(screen.getByTestId('collector-search')).toHaveValue('');
		expect(mocks.fetchCollectors).toHaveBeenLastCalledWith(
			{ q: '', sort: 'display_name', page: 1 },
			24
		);
	});

	it('links the profile and the collection of every listed member', async () => {
		mocks.fetchCollectors.mockResolvedValue(
			collectors({
				data: [
					collector,
					{
						...collector,
						id: 8,
						display_name: 'Ohne Hefte',
						avatar_url: '/api/v1/users/8/avatar',
						location: null,
						issue_count: 0
					},
					{ ...collector, id: 9, display_name: 'Ein Heft', issue_count: 1 }
				],
				total: 3
			})
		);
		render(ExplorePage);

		const [first, second, third] = await screen.findAllByTestId('collector-card');
		expect(mocks.fetchCollectors).toHaveBeenCalledWith(
			{ q: '', sort: 'collection_size', page: 1 },
			24
		);
		expect(within(first).getByRole('link', { name: 'Mira Muster' })).toHaveAttribute(
			'href',
			'/users/7'
		);
		expect(
			within(first).getByRole('link', { name: 'Sammlung ansehen: Mira Muster' })
		).toHaveAttribute('href', '/users/7/collection');
		expect(first).toHaveTextContent('Köln');
		expect(first).toHaveTextContent('1.234 verschiedene Hefte');
		expect(first).toHaveTextContent('Noch keine Tauschbewertungen');
		expect(within(first).getByTestId('member-avatar')).toHaveTextContent('MM');
		expect(second).toHaveTextContent('Noch keine Hefte');
		expect(second.querySelector('img')).toHaveAttribute('src', '/api/v1/users/8/avatar');
		expect(third).toHaveTextContent('1 Heft');
		expect(screen.queryByTestId('collector-pagination')).not.toBeInTheDocument();
	});

	it('keeps search, sorting and page in the address', async () => {
		mocks.fetchCollectors.mockResolvedValue(collectors({ total: 60 }));
		render(ExplorePage);
		const user = userEvent.setup();
		await screen.findByTestId('collector-list');

		await user.click(screen.getByRole('button', { name: 'Weiter' }));
		expect(mocks.goto).toHaveBeenLastCalledWith('/explore?page=2', {
			replace: false,
			reset: false
		});
		await waitFor(() =>
			expect(screen.getByTestId('collector-pagination')).toHaveTextContent('Seite 2 von 3')
		);

		await user.selectOptions(screen.getByTestId('collector-sort'), 'display_name');
		expect(mocks.goto).toHaveBeenLastCalledWith('/explore?sort=display_name', expect.anything());

		await user.type(screen.getByTestId('collector-search'), ' Mira ');
		await user.click(screen.getByRole('button', { name: 'Suchen' }));
		expect(mocks.goto).toHaveBeenLastCalledWith(
			'/explore?q=Mira&sort=display_name',
			expect.anything()
		);
		await waitFor(() =>
			expect(mocks.fetchCollectors).toHaveBeenLastCalledWith(
				{ q: 'Mira', sort: 'display_name', page: 1 },
				24
			)
		);
		expect(screen.getByTestId('collector-search')).toHaveValue('Mira');
	});

	it('returns to the plain address when the search is cleared', async () => {
		mocks.setUrl('/explore?q=Mira');
		render(ExplorePage);
		const user = userEvent.setup();
		await screen.findByTestId('collector-list');

		await user.clear(screen.getByTestId('collector-search'));
		await user.click(screen.getByRole('button', { name: 'Suchen' }));
		expect(mocks.goto).toHaveBeenLastCalledWith('/explore', { replace: false, reset: false });
		await waitFor(() =>
			expect(mocks.fetchCollectors).toHaveBeenLastCalledWith(
				{ q: '', sort: 'collection_size', page: 1 },
				24
			)
		);
	});

	it('moves to the last page when members left the list', async () => {
		mocks.setUrl('/explore?page=5');
		mocks.fetchCollectors.mockResolvedValueOnce(collectors({ data: [], total: 30 }));
		mocks.fetchCollectors.mockResolvedValueOnce(collectors({ page: 2, total: 30 }));
		render(ExplorePage);

		expect(await screen.findByTestId('collector-card')).toBeInTheDocument();
		expect(mocks.goto).toHaveBeenCalledWith('/explore?page=2', { replace: true, reset: false });
		expect(screen.getByTestId('collector-pagination')).toHaveTextContent('Seite 2 von 2');
	});

	it.each([
		['/explore', 'Zurzeit hat kein Mitglied Profil und Sammlung öffentlich gestellt.'],
		['/explore?q=Nobody', 'Kein Mitglied mit öffentlicher Sammlung passt zu dieser Suche.']
	])('explains an empty list at %s', async (path, expected) => {
		mocks.setUrl(path);
		mocks.fetchCollectors.mockResolvedValue(collectors({ data: [], total: 0 }));
		render(ExplorePage);

		expect(await screen.findByTestId('collectors-empty')).toHaveTextContent(expected);
	});

	it.each([
		[new UserError('Netzwerkfehler'), 'Netzwerkfehler'],
		['untyped failure', 'Die Sammlungen konnten nicht geladen werden.']
	])('reports a failure and retries (%s)', async (cause, expected) => {
		mocks.fetchCollectors.mockRejectedValueOnce(cause);
		render(ExplorePage);

		expect(await screen.findByRole('alert')).toHaveTextContent(expected);
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('collector-card')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('ignores the answer of an outdated request', async () => {
		let answerFirst: (value: unknown) => void = () => {};
		let failSecond: (cause: Error) => void = () => {};
		mocks.fetchCollectors
			.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
			.mockImplementationOnce(() => new Promise((_, reject) => (failSecond = reject)))
			.mockResolvedValueOnce(
				collectors({ data: [{ ...collector, id: 9, display_name: 'Aktuell' }] })
			);
		render(ExplorePage);
		await waitFor(() => expect(mocks.fetchCollectors).toHaveBeenCalledTimes(1));
		mocks.setUrl('/explore?q=a');
		await waitFor(() => expect(mocks.fetchCollectors).toHaveBeenCalledTimes(2));
		mocks.setUrl('/explore?q=aktuell');
		expect(await screen.findByText('Aktuell')).toBeInTheDocument();

		answerFirst(collectors());
		failSecond(new Error('Zu spät'));
		await new Promise((resolve) => setTimeout(resolve));
		expect(screen.getAllByTestId('collector-card')).toHaveLength(1);
		expect(screen.getByText('Aktuell')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});

const statistics = {
	generated_at: '2026-12-26T11:05:00',
	rules: { refresh_minutes: 15, trade_window_days: 90, minimum_members: 3, ranking_limit: 10 },
	totals: { collectors: 12, copies: 3456, completed_trades: 1 },
	popular_series: [
		{ rank: 1, series_name: 'Maddrax', series_slug: 'maddrax', collector_count: 12 },
		{ rank: 2, series_name: 'John Sinclair', series_slug: 'john-sinclair', collector_count: 4 }
	],
	wanted_issues: [
		{
			rank: 1,
			issue_id: 42,
			issue_number: 42,
			title: 'Dunkle Zukunft',
			series_name: 'Maddrax',
			series_slug: 'maddrax',
			cover_local_path: '/media/covers/42.jpg',
			cover_edition: '1. Auflage',
			member_count: 4
		},
		{
			rank: 2,
			issue_id: 43,
			issue_number: 43,
			title: 'Die Flucht',
			series_name: 'Maddrax',
			series_slug: 'maddrax',
			cover_local_path: '/media/covers/43.jpg',
			cover_edition: null,
			member_count: 3
		}
	],
	active_traders: [
		{ rank: 1, trade_count: 2, member: { id: 7, display_name: 'Mira', avatar_url: null } },
		{ rank: 1, trade_count: 2, member: null },
		{ rank: 3, trade_count: 1, member: null }
	]
};

describe('community statistics page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.fetchCommunityStatistics.mockResolvedValue(statistics);
	});

	it('shows totals, rankings and the rule behind each of them', async () => {
		render(StatisticsPage);

		const totals = await screen.findByTestId('statistics-totals');
		expect(totals).toHaveTextContent('Sammelnde Mitglieder 12');
		expect(totals).toHaveTextContent('Hefte erfasst 3.456');
		expect(screen.getByTestId('statistics-date')).toHaveTextContent(
			/^Stand: 26\.12\.2026, 12:05 Uhr\. .*15 Minuten/
		);

		const series = screen.getByTestId('popular-series');
		expect(within(series).getByRole('link', { name: 'Maddrax' })).toHaveAttribute(
			'href',
			'/series/maddrax'
		);
		expect(series).toHaveTextContent('12 Mitglieder');
		expect(screen.getByTestId('popular-series-rule')).toHaveTextContent('ab 3 Mitgliedern');

		const issues = screen.getByTestId('wanted-issues');
		expect(
			within(issues).getByRole('link', { name: 'Maddrax #42: Dunkle Zukunft' })
		).toHaveAttribute('href', '/issues/42');
		// Only a cover that belongs to another issue needs a note.
		expect(within(issues).getAllByText(/^Cover:/)).toHaveLength(1);
		expect(within(issues).getByText('Cover: 1. Auflage')).toBeInTheDocument();
		expect(screen.getByTestId('wanted-issues-rule')).toHaveTextContent('Aktueller Stand');
		expect(screen.getByTestId('active-traders-rule')).toHaveTextContent('Letzte 90 Tage');
	});

	it('names only members with a public profile and keeps shared ranks', async () => {
		render(StatisticsPage);

		const [named, hidden, last] = await screen.findAllByTestId('active-trader');
		expect(within(named).getByRole('link', { name: 'Mira' })).toHaveAttribute('href', '/users/7');
		expect(named).toHaveTextContent('Platz 1');
		expect(hidden).toHaveTextContent('Platz 1 Mitglied mit privatem Profil 2 Tausche');
		expect(within(hidden).queryByRole('link')).not.toBeInTheDocument();
		expect(last).toHaveTextContent('Platz 3');
		expect(last).toHaveTextContent('1 Tausch');
	});

	it('explains empty rankings', async () => {
		mocks.fetchCommunityStatistics.mockResolvedValue({
			...statistics,
			totals: { collectors: 0, copies: 0, completed_trades: 0 },
			popular_series: [],
			wanted_issues: [],
			active_traders: []
		});
		render(StatisticsPage);

		expect(await screen.findByTestId('popular-series-empty')).toHaveTextContent(
			'mindestens 3 Mitgliedern gesammelt'
		);
		expect(screen.getByTestId('wanted-issues-empty')).toBeInTheDocument();
		expect(screen.getByTestId('active-traders-empty')).toHaveTextContent('letzten 90 Tagen');
	});

	it.each([
		[new UserError('Netzwerkfehler'), 'Netzwerkfehler'],
		['untyped failure', 'Die Statistik konnte nicht geladen werden.']
	])('reports a failure and retries (%s)', async (cause, expected) => {
		mocks.fetchCommunityStatistics.mockRejectedValueOnce(cause);
		render(StatisticsPage);

		expect(await screen.findByRole('alert')).toHaveTextContent(expected);
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByTestId('statistics-totals')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});
});
