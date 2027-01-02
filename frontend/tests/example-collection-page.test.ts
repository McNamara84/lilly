import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ExamplePage from '../src/routes/explore/example/+page.svelte';

const { page, catalogue, issues } = vi.hoisted(() => ({
	page: { url: new URL('http://localhost/explore/example') },
	catalogue: vi.fn(),
	issues: vi.fn()
}));
vi.mock('$app/state', () => ({ page }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => '/' + path }));
vi.mock('#lib/api/series.js', () => ({ fetchSeries: catalogue, fetchSeriesIssues: issues }));
vi.mock('#lib/stores/auth.svelte.js', () => ({ getAuthState: () => ({ isAuthenticated: false }) }));

const series = [
	{ slug: 'future', name: 'Maddrax – Die dunkle Zukunft der Erde' },
	{ slug: 'ghost', name: 'Geisterjäger John Sinclair' }
];
function sampleIssues(slug: string) {
	return {
		data: [1, 2, 3].map((n) => ({
			id: (slug === 'future' ? 100 : 200) + n,
			issue_number: n,
			title: slug + ' ' + n,
			cover_local_path: '/covers/' + slug + n + '.jpg'
		}))
	};
}

describe('Fictional example collection', () => {
	beforeEach(() => {
		page.url.search = '';
		catalogue.mockReset().mockResolvedValue(series);
		issues.mockReset().mockImplementation(async (slug: string) => sampleIssues(slug));
	});

	it('identifies the example and uses a separate directory and sample lists', async () => {
		render(ExamplePage);
		expect(screen.getByText(/fiktive Sammlerin/)).toBeVisible();
		expect(screen.getByRole('link', { name: 'Alle Sammlungen' })).toHaveAttribute(
			'href',
			'/explore'
		);
		expect(await screen.findAllByText('4 Exemplare')).toHaveLength(2);
		expect(screen.getByRole('link', { name: 'Sammlung ansehen' })).toHaveAttribute(
			'href',
			'/explore/example?view=collection'
		);
		expect(screen.getByRole('link', { name: 'Tauschliste ansehen' })).toHaveAttribute(
			'href',
			'/explore/example?view=trade'
		);
		expect(issues.mock.calls).toEqual([
			['ghost', 1, 3],
			['future', 1, 3]
		]);
	});

	it.each([
		['collection', 'Monikas Sammlung', [201, 202, 203, 101, 102, 103]],
		['trade', 'Monikas Tauschliste', [202, 101]]
	] as const)('links the %s view to the correct catalogue issues', async (view, title, ids) => {
		page.url.search = '?view=' + view;
		render(ExamplePage);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
		expect(screen.getByRole('link', { name: 'Zum Beispielprofil' })).toHaveAttribute(
			'href',
			'/explore/example'
		);
		const links = await screen.findAllByRole('link', { name: /Nr\./ });
		expect(links.map((a) => a.getAttribute('href'))).toEqual(ids.map((id) => '/issues/' + id));
		if (view === 'collection') expect(screen.getAllByText('2 Exemplare')).toHaveLength(2);
		else expect(screen.getAllByText('Heft ansehen')).toHaveLength(2);
	});

	it('does not present an unrelated or missing series as part of the example', async () => {
		catalogue.mockResolvedValueOnce([
			series[0],
			{ slug: 'special', name: 'Geisterjäger John Sinclair Spezial' }
		]);
		render(ExamplePage);
		await screen.findByText(/gerade nicht verfügbar/);
		expect(issues).not.toHaveBeenCalled();
		expect(screen.queryByRole('link', { name: 'Tauschliste ansehen' })).toBeNull();
	});

	it('rejects incomplete shelves and can recover from a failed retry', async () => {
		const data = sampleIssues('ghost').data;
		issues.mockResolvedValueOnce({ data: [data[0], data[0], data[2]] });
		render(ExamplePage);
		const retry = () => screen.findByRole('button', { name: 'Erneut versuchen' });
		await retry();
		catalogue.mockRejectedValueOnce(new Error('offline'));
		await userEvent.click(await retry());
		await userEvent.click(await retry());
		expect(await screen.findByText('Monikas Sammlung')).toBeVisible();
		expect(screen.queryByRole('status')).toBeNull();
		expect(catalogue).toHaveBeenCalledTimes(3);
	});
});
