import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import AdminSeriesPage from '../src/routes/admin/series/+page.svelte';

vi.mock('#lib/api/admin.js', () => ({
	fetchAllSeries: vi.fn(),
	deactivateSeries: vi.fn(),
	deactivateEdition: vi.fn()
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

import { fetchAllSeries, deactivateEdition, deactivateSeries } from '#lib/api/admin.js';

const mockSeries = [
	{
		id: 1,
		name: 'Maddrax',
		slug: 'maddrax',
		publisher: 'Bastei',
		genre: 'Science-Fiction',
		frequency: 'biweekly',
		total_issues: 620,
		status: 'running',
		active: true,
		source_url: 'https://maddraxikon.de',
		editions: [{ key: '1', name: '1. Auflage', is_main: true, active: true, issue_count: 620 }]
	},
	{
		id: 2,
		name: 'Dorian Hunter',
		slug: 'dorian-hunter',
		publisher: 'Bastei',
		genre: 'Horror',
		frequency: null,
		total_issues: 60,
		status: 'completed',
		active: false,
		latest_import_job_id: 7,
		source_url: null,
		editions: [{ key: '1', name: '1. Auflage', is_main: true, active: false, issue_count: 60 }]
	}
];

describe('Admin Series Page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('shows loading state initially', () => {
		vi.mocked(fetchAllSeries).mockReturnValue(new Promise(() => {}));
		render(AdminSeriesPage);

		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Serien...');
	});

	it('renders series table after loading', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		expect(screen.getByText('Maddrax')).toBeInTheDocument();
		expect(screen.getByText('Dorian Hunter')).toBeInTheDocument();
		expect(screen.getByText('Laufend')).toBeInTheDocument();
		expect(screen.getByText('Abgeschlossen')).toBeInTheDocument();
	});

	it('shows empty state when no series exist', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue([]);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('empty-state')).toBeInTheDocument();
		});
	});

	it('shows error message on fetch failure', async () => {
		vi.mocked(fetchAllSeries).mockRejectedValue(new Error('Connection refused'));
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent('Connection refused');
		});
	});

	it('keeps an unknown status and total recognizable', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue([
			{ ...mockSeries[0], status: 'paused', total_issues: null }
		]);
		render(AdminSeriesPage);

		const table = await screen.findByTestId('series-table');
		expect(table).toHaveTextContent('paused');
		expect(table).toHaveTextContent('–');
	});

	it('displays active/inactive status indicators', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		const activeLabels = screen.getAllByLabelText('Aktiv');
		const inactiveLabels = screen.getAllByLabelText('Inaktiv');
		expect(activeLabels).toHaveLength(1);
		expect(inactiveLabels).toHaveLength(1);
	});

	it('shows deactivation for active series and review navigation for inactive series', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		const buttons = screen.getAllByTestId('toggle-active-button');
		expect(buttons[0]).toHaveTextContent('Deaktivieren');
		expect(screen.getByTestId('review-import-link')).toHaveTextContent('Import prüfen');
		expect(screen.getByTestId('review-import-link')).toHaveAttribute('href', '/admin/import/7');
	});

	it('calls deactivateSeries when clicking deactivate button', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		vi.mocked(deactivateSeries).mockResolvedValue(undefined);
		const user = userEvent.setup();
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		const buttons = screen.getAllByTestId('toggle-active-button');
		await user.click(buttons[0]);

		expect(deactivateSeries).toHaveBeenCalledWith('maddrax');
	});

	it('does not expose direct activation for an inactive series', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		expect(screen.getAllByTestId('toggle-active-button')).toHaveLength(1);
		expect(screen.getByTestId('review-import-link')).toHaveAttribute('href', '/admin/import/7');
	});

	it('links to import creation when an inactive series has no reviewable job', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue([{ ...mockSeries[1], latest_import_job_id: null }]);
		render(AdminSeriesPage);

		await waitFor(() => expect(screen.getByTestId('review-import-link')).toBeInTheDocument());
		expect(screen.getByTestId('review-import-link')).toHaveTextContent('Import starten');
		expect(screen.getByTestId('review-import-link')).toHaveAttribute('href', '/admin/import');
	});

	it('lists further editions below their series', async () => {
		const [published] = mockSeries;
		const edition = { key: '2', name: '2. Auflage', is_main: false, active: true, issue_count: 48 };
		vi.mocked(fetchAllSeries).mockResolvedValue([
			{
				...published,
				latest_import_job_id: 9,
				editions: [
					...published.editions,
					edition,
					{ ...edition, key: '3', name: '3. Auflage', active: false }
				]
			},
			{
				...published,
				id: 3,
				latest_import_job_id: null,
				editions: [{ ...edition, active: false }]
			}
		]);
		vi.mocked(deactivateEdition).mockResolvedValue(undefined);
		render(AdminSeriesPage);

		const [second, third, withoutImport] = await screen.findAllByTestId('edition-row');
		expect(screen.queryByText('1. Auflage')).not.toBeInTheDocument();
		expect(second).toHaveTextContent('2. Auflage');
		expect(second).toHaveTextContent('48');
		expect(within(second).getByRole('img', { name: 'Aktiv' })).toBeInTheDocument();
		expect(within(third).getByRole('img', { name: 'Inaktiv' })).toBeInTheDocument();
		expect(
			within(third).getByRole('link', { name: 'Import prüfen: Maddrax, 3. Auflage' })
		).toHaveAttribute('href', '/admin/import/9');
		expect(within(withoutImport).queryByRole('link')).not.toBeInTheDocument();

		await userEvent.click(
			within(second).getByRole('button', { name: 'Deaktivieren: Maddrax, 2. Auflage' })
		);
		expect(deactivateEdition).toHaveBeenCalledWith('maddrax', '2');
		expect(deactivateSeries).not.toHaveBeenCalled();
		await waitFor(() => expect(fetchAllSeries).toHaveBeenCalledTimes(2));
	});

	it('displays total issue count', async () => {
		vi.mocked(fetchAllSeries).mockResolvedValue(mockSeries);
		render(AdminSeriesPage);

		await waitFor(() => {
			expect(screen.getByTestId('series-table')).toBeInTheDocument();
		});

		expect(screen.getByText('620')).toBeInTheDocument();
		expect(screen.getByText('60')).toBeInTheDocument();
	});

	it('has page title', () => {
		vi.mocked(fetchAllSeries).mockReturnValue(new Promise(() => {}));
		render(AdminSeriesPage);

		expect(screen.getByTestId('admin-series-title')).toHaveTextContent('Serien-Verwaltung');
	});
});
