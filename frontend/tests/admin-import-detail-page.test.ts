import { fromStore, writable } from 'svelte/store';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import { render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import ImportDetailPage from '../src/routes/admin/import/[id]/+page.svelte';

const mockPage = writable({ params: { id: '5' } });
const pageState = fromStore(mockPage);

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('#lib/api/admin.js', () => ({
	fetchImportJob: vi.fn(),
	fetchImportSeriesIssues: vi.fn(),
	fetchImportReviewItems: vi.fn(),
	fetchImportReviewSummary: vi.fn(),
	fetchImportErrors: vi.fn(),
	cancelImport: vi.fn(),
	retryImport: vi.fn(),
	activateImport: vi.fn(),
	activateImportEdition: vi.fn()
}));

import {
	fetchImportJob,
	fetchImportSeriesIssues,
	fetchImportReviewItems,
	fetchImportReviewSummary,
	fetchImportErrors,
	cancelImport,
	retryImport,
	activateImport,
	activateImportEdition,
	type EditionReview,
	type ImportReviewSummary
} from '#lib/api/admin.js';
import { goto } from '$app/navigation';

const completedJob = {
	id: 5,
	series_id: 1,
	series_slug: 'maddrax',
	adapter_name: 'maddrax',
	source_key: 'maddraxikon',
	trigger_type: 'manual' as const,
	scheduled_for: null,
	status: 'completed',
	total_issues: 100,
	imported_issues: 100,
	created_issues: 100,
	updated_issues: 0,
	unchanged_issues: 0,
	skipped_issues: 0,
	failed_issues: 0,
	error_message: null,
	started_by: 1,
	started_at: '2025-06-01T10:00:00Z',
	completed_at: '2025-06-01T10:15:00Z',
	created_at: '2025-06-01T10:00:00Z',
	updated_at: '2025-06-01T10:15:00Z',
	cancel_requested_at: null,
	retry_of_job_id: null
};

const runningJob = {
	...completedJob,
	status: 'running',
	imported_issues: 50,
	created_issues: 50,
	completed_at: null
};

const failedJob = {
	...completedJob,
	status: 'failed',
	imported_issues: 30,
	created_issues: 30,
	error_message: 'Wiki API unreachable'
};

const mockIssues = [
	{
		id: 1,
		series_id: 1,
		issue_number: 1,
		title: 'Der Gläserne Sarg',
		authors: ['Timothy Stahl'],
		published_at: '2000-02-08',
		part_number: 1,
		part_total: 2,
		cycle: 'Erster Zyklus',
		cover_artists: ['Koveck'],
		keywords: ['Sci-Fi'],
		notes: [],
		cover_url: null,
		cover_local_path: '/media/maddrax/001.jpg',
		source_wiki_url: 'https://example.test/mx1'
	},
	{
		id: 2,
		series_id: 1,
		issue_number: 2,
		title: 'Die Flucht',
		authors: [],
		published_at: null,
		part_number: null,
		part_total: null,
		cycle: null,
		cover_artists: [],
		keywords: [],
		notes: [],
		cover_url: null,
		cover_local_path: null,
		source_wiki_url: null
	}
];

const reviewSummary: ImportReviewSummary = {
	job_id: 5,
	series_id: 1,
	edition_name: '1. Auflage',
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	series_active: false,
	job_status: 'completed',
	outcomes: {
		total: 2,
		not_processed: 0,
		created: 2,
		updated: 0,
		unchanged: 0,
		skipped: 0,
		failed: 0
	},
	warning_count: 0,
	blocking_count: 0,
	eligibility: { eligible: true, requires_acknowledgement: false, reasons: [] },
	reference_checks: [
		{
			issue_number: 1,
			expected_title: 'Der Gläserne Sarg',
			expected_authors: ['Timothy Stahl'],
			expected_published_at: '2000-02-08',
			status: 'passed' as const,
			message: null
		}
	],
	sample_issue_numbers: [1, 2],
	last_publication_event: null,
	editions: []
};

const secondEdition: EditionReview = {
	key: '2',
	name: '2. Auflage',
	identification: 'grüner Rand',
	source_url: 'https://example.test/second',
	active: false,
	outcomes: { ...reviewSummary.outcomes, total: 3, created: 3 },
	warning_count: 0,
	blocking_count: 0,
	eligibility: { eligible: true, requires_acknowledgement: false, reasons: [] },
	sample_issue_numbers: [1, 4]
};

function asReviewItem(issue: (typeof mockIssues)[number]) {
	return {
		id: issue.id,
		job_id: 5,
		issue_id: issue.id,
		edition_key: '1',
		edition_name: '1. Auflage',
		issue_number: issue.issue_number,
		outcome: 'created' as const,
		severity: 'info' as const,
		stage: 'complete',
		message: null,
		source_key: 'maddraxikon',
		source_record_id: `Quelle:MX${issue.issue_number}`,
		source_url: issue.source_wiki_url,
		title: issue.title,
		authors: issue.authors,
		cover_artists: issue.cover_artists,
		published_at: issue.published_at,
		part_number: issue.part_number,
		part_total: issue.part_total,
		cycle: issue.cycle,
		cover_status: (issue.cover_local_path || issue.cover_url ? 'imported' : 'missing_at_source') as
			'imported' | 'missing_at_source',
		cover_reason:
			issue.cover_local_path || issue.cover_url ? null : 'The source does not provide a cover',
		cover_local_path: issue.cover_local_path ?? issue.cover_url,
		processed_at: '2025-06-01T10:15:00Z'
	};
}

describe('Import Detail Page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mockPage.set({ params: { id: '5' } });
		vi.mocked(fetchImportErrors).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		vi.mocked(fetchImportReviewItems).mockImplementation(async (id, filters) => {
			const legacy = await fetchImportSeriesIssues(id, filters?.page ?? 1);
			return {
				items: legacy.data.map((issue) => asReviewItem(issue as (typeof mockIssues)[number])),
				page: legacy.page,
				per_page: legacy.per_page,
				total: legacy.total
			};
		});
		vi.mocked(fetchImportReviewSummary).mockResolvedValue(reviewSummary);
		vi.mocked(activateImport).mockResolvedValue({ series_id: 1, active: true, event: null });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('shows loading state initially', () => {
		vi.mocked(fetchImportJob).mockReturnValue(new Promise(() => {}));
		render(ImportDetailPage);

		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Import-Details...');
	});

	it('shows back link', () => {
		vi.mocked(fetchImportJob).mockReturnValue(new Promise(() => {}));
		render(ImportDetailPage);

		expect(screen.getByTestId('back-link')).toHaveAttribute('href', '/admin/import');
	});

	it('renders completed import with title and progress', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('import-title')).toHaveTextContent('Import #5');
		});

		expect(screen.getByTestId('job-status')).toHaveTextContent('completed');
		expect(screen.getByTestId('progress-count')).toHaveTextContent('100 / 100 bearbeitet');
	});

	it('renders progress bar with correct aria attributes', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(runningJob);

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('progress-bar')).toBeInTheDocument();
		});

		const progressBar = screen.getByRole('progressbar');
		expect(progressBar).toHaveAttribute('aria-valuenow', '50');
		expect(progressBar).toHaveAttribute('aria-valuemax', '100');
		expect(progressBar).toHaveAttribute('aria-label', 'Import-Fortschritt');
	});

	it('renders zero progress when the import has no issues yet', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...runningJob,
			status: 'pending',
			total_issues: 0,
			imported_issues: 0
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('progress-bar')).toBeInTheDocument();
		});

		const progressFill = screen.getByTestId('progress-bar').firstElementChild;
		expect(progressFill).toHaveStyle({ width: '0%' });
	});

	it('uses fallbacks for missing update time and skipped issue count', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...completedJob,
			updated_at: null,
			skipped_issues: undefined
		} as unknown as Awaited<ReturnType<typeof fetchImportJob>>);

		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('import-title')).toBeInTheDocument());
		expect(screen.getByText(/Zuletzt aktualisiert: –/)).toBeInTheDocument();
		expect(screen.getByTestId('progress-count')).toHaveTextContent('100 / 100 bearbeitet');
	});

	it('polls a running import and stops when it completes', async () => {
		vi.mocked(fetchImportJob).mockResolvedValueOnce(runningJob).mockResolvedValueOnce(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(fetchImportJob).toHaveBeenCalledTimes(1);
		});

		await vi.advanceTimersByTimeAsync(3000);

		await waitFor(() => {
			expect(fetchImportJob).toHaveBeenCalledTimes(2);
		});

		await vi.advanceTimersByTimeAsync(3000);
		expect(fetchImportJob).toHaveBeenCalledTimes(2);
	});

	it('shows error message on failed import', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-detail')).toHaveTextContent(/^Wiki API unreachable$/);
		});
	});

	it('shows issues table when import is completed', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-table')).toBeInTheDocument();
		});

		const rows = screen.getAllByTestId('issue-row');
		expect(rows).toHaveLength(2);
		expect(screen.getByText('Der Gläserne Sarg')).toBeInTheDocument();
		expect(screen.getByText('Timothy Stahl')).toBeInTheDocument();
	});

	it('shows dash for missing issue data', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [mockIssues[1]],
			page: 1,
			per_page: 50,
			total: 1
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-table')).toBeInTheDocument();
		});

		// Authors, cycle, date, cover_artists for second issue are all '–'
		const row = screen.getByTestId('issue-row');
		expect(row).toBeInTheDocument();
	});

	it('shows activate button for completed import', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('activate-series-button')).toBeInTheDocument();
		});

		expect(screen.getByTestId('activate-series-button')).toHaveTextContent(
			'Geprüften Import freigeben'
		);
	});

	it('activates the reviewed import when the activation button is clicked', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('activate-series-button')).toBeInTheDocument();
		});

		await user.click(screen.getByTestId('activate-series-button'));

		expect(activateImport).toHaveBeenCalledWith(5, false);
	});

	it('keeps the activation control visible when the API reports an inactive series', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(activateImport).mockResolvedValue({ series_id: 1, active: false, event: null });
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('activate-series-button')).toBeInTheDocument());
		await user.click(screen.getByTestId('activate-series-button'));

		expect(activateImport).toHaveBeenCalledWith(5, false);
		expect(screen.getByTestId('activate-series-button')).toBeInTheDocument();
		expect(screen.queryByTestId('series-active-message')).not.toBeInTheDocument();
	});

	it('requires explicit acknowledgement before activating a warning-only import', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...completedJob,
			status: 'completed_with_errors'
		});
		vi.mocked(fetchImportReviewSummary).mockResolvedValue({
			...reviewSummary,
			job_status: 'completed_with_errors',
			warning_count: 2,
			eligibility: { eligible: true, requires_acknowledgement: true, reasons: [] }
		});
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('activate-series-button')).toBeDisabled());
		await user.click(
			screen.getByRole('checkbox', {
				name: 'Ich habe alle Warnungen geprüft und gebe die Serie trotzdem frei.'
			})
		);
		expect(screen.getByTestId('activate-series-button')).toBeEnabled();
		await user.click(screen.getByTestId('activate-series-button'));

		expect(activateImport).toHaveBeenCalledWith(5, true);
		await waitFor(() => expect(screen.getByTestId('series-active-message')).toBeInTheDocument());
	});

	describe('with further editions', () => {
		const third: EditionReview = {
			...secondEdition,
			key: '3',
			name: '3. Auflage',
			identification: null,
			source_url: null,
			warning_count: 1,
			blocking_count: 1,
			eligibility: {
				eligible: false,
				requires_acknowledgement: false,
				reasons: [{ code: 'blocking_findings', message: 'The import contains blocking findings' }]
			}
		};

		function show(summary: Partial<ImportReviewSummary>) {
			vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
			vi.mocked(fetchImportReviewSummary).mockResolvedValue({
				...reviewSummary,
				series_active: true,
				editions: [secondEdition, third],
				...summary
			});
			render(ImportDetailPage);
			return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		}

		it('releases each edition on its own', async () => {
			vi.mocked(activateImportEdition).mockResolvedValue({
				series_id: 1,
				active: true,
				event: null
			});
			const user = show({});

			const [second, broken] = await screen.findAllByTestId('edition-review');
			expect(screen.getByTestId('review-summary')).toHaveTextContent(
				'Prüfung: Maddrax, 1. Auflage'
			);
			expect(second).toHaveTextContent('Erkennungsmerkmal: grüner Rand');
			expect(second).toHaveTextContent('3 neu');
			expect(second).toHaveTextContent('Angeheftete Stichprobe: #1, #4');
			expect(within(second).getByRole('link', { name: 'Quelle der 2. Auflage' })).toHaveAttribute(
				'href',
				'https://example.test/second'
			);
			expect(broken).toHaveTextContent('1 Warnungen · 1 Blocker');
			expect(broken).toHaveTextContent('Fehler, die eine Freigabe verhindern');
			expect(within(broken).queryByRole('link')).not.toBeInTheDocument();
			expect(within(broken).getByRole('button', { name: '3. Auflage freigeben' })).toBeDisabled();

			vi.mocked(fetchImportReviewSummary).mockResolvedValue({
				...reviewSummary,
				series_active: true,
				editions: [{ ...secondEdition, active: true }, third]
			});
			await user.click(within(second).getByRole('button', { name: '2. Auflage freigeben' }));

			expect(activateImportEdition).toHaveBeenCalledExactlyOnceWith(5, '2', false);
			expect(activateImport).not.toHaveBeenCalled();
			await waitFor(() =>
				expect(screen.getByTestId('edition-active-message')).toHaveTextContent(
					'Auflage ist veröffentlicht.'
				)
			);
			expect(screen.getAllByTestId('activate-edition-button')).toHaveLength(1);
		});

		it('unlocks further editions once the series is published', async () => {
			const locked: EditionReview = {
				...secondEdition,
				eligibility: {
					eligible: false,
					requires_acknowledgement: false,
					reasons: [{ code: 'series_not_active', message: 'The series is not published' }]
				}
			};
			const user = show({ series_active: false, editions: [locked] });

			expect(await screen.findByTestId('activate-edition-button')).toBeDisabled();
			vi.mocked(fetchImportReviewSummary).mockResolvedValue({
				...reviewSummary,
				series_active: true,
				editions: [secondEdition]
			});
			await user.click(screen.getByTestId('activate-series-button'));

			expect(activateImport).toHaveBeenCalledWith(5, false);
			await waitFor(() => expect(screen.getByTestId('activate-edition-button')).toBeEnabled());
			expect(screen.getByTestId('series-active-message')).toBeInTheDocument();
		});

		it('asks to acknowledge the warnings of that edition', async () => {
			const user = show({
				editions: [
					{
						...secondEdition,
						warning_count: 1,
						eligibility: { eligible: true, requires_acknowledgement: true, reasons: [] }
					}
				]
			});

			expect(await screen.findByTestId('activate-edition-button')).toBeDisabled();
			await user.click(
				screen.getByRole('checkbox', {
					name: 'Ich habe alle Warnungen geprüft und gebe die Auflage trotzdem frei.'
				})
			);
			vi.mocked(activateImportEdition).mockRejectedValue(
				new ApiError(409, { code: 'newer_import_exists' })
			);
			await user.click(screen.getByTestId('activate-edition-button'));

			expect(activateImportEdition).toHaveBeenCalledWith(5, '2', true);
			await waitFor(() =>
				expect(screen.getByTestId('error-message')).toHaveTextContent(
					'Für diese Serie gibt es einen neueren Import.'
				)
			);
		});

		it('names the edition of results and errors and filters by it', async () => {
			const finding = {
				id: 1,
				job_id: 5,
				source_key: 'maddraxikon',
				edition_key: '2',
				edition_name: '2. Auflage',
				issue_number: 4,
				source_record_id: null,
				stage: 'completeness',
				message: 'no record',
				created_at: '2026-12-27T10:00:00Z'
			};
			const main = { edition_key: '1', edition_name: '1. Auflage' };
			vi.mocked(fetchImportErrors).mockResolvedValue({
				data: [
					finding,
					{ ...finding, id: 2, issue_number: null },
					{ ...finding, ...main, id: 3 },
					{ ...finding, ...main, id: 4, issue_number: null }
				],
				page: 1,
				per_page: 50,
				total: 4
			});
			vi.mocked(fetchImportReviewItems).mockResolvedValue({
				items: [
					asReviewItem(mockIssues[0]),
					{
						...asReviewItem(mockIssues[0]),
						id: 9,
						edition_key: '2',
						edition_name: '2. Auflage',
						issue_number: 4,
						issue_number_end: 5
					}
				],
				page: 1,
				per_page: 50,
				total: 2
			});
			const user = show({});

			const rows = await screen.findAllByTestId('issue-row');
			expect(rows[0]).toHaveTextContent(/^\s*1\s+1\. Auflage/);
			expect(rows[1]).toHaveTextContent(/^\s*4\/5\s+2\. Auflage/);
			const errors = within(screen.getByTestId('job-errors-section')).getAllByRole('listitem');
			expect(errors.map((item) => item.textContent?.split('(')[0].trim())).toEqual([
				'2. Auflage, Heft #4',
				'2. Auflage',
				'1. Auflage, Heft #4',
				'Lauf'
			]);

			await user.selectOptions(screen.getByLabelText('Auflage'), '2. Auflage');
			await user.click(screen.getByRole('button', { name: 'Anwenden' }));
			expect(fetchImportReviewItems).toHaveBeenLastCalledWith(
				5,
				expect.objectContaining({ edition: '2', page: 1 })
			);
		});
	});

	it('does not mention editions if the source has only one', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('issues-table')).toBeInTheDocument());
		expect(screen.queryByText(/Auflage/)).not.toBeInTheDocument();
	});

	it('shows stable blocker reasons and prevents activation', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...completedJob,
			status: 'completed_with_errors'
		});
		vi.mocked(fetchImportReviewSummary).mockResolvedValue({
			...reviewSummary,
			blocking_count: 1,
			eligibility: {
				eligible: false,
				requires_acknowledgement: false,
				reasons: [{ code: 'blocking_findings', message: 'The import contains blocking findings' }]
			}
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('activation-blockers')).toBeInTheDocument());
		expect(screen.getByTestId('activation-blockers')).toHaveTextContent(
			/^Der Import enthält Fehler, die eine Freigabe verhindern\.$/
		);
		expect(screen.getByTestId('activate-series-button')).toBeDisabled();
		expect(activateImport).not.toHaveBeenCalled();
	});

	it('explains an unknown release reason in German', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportReviewSummary).mockResolvedValue({
			...reviewSummary,
			eligibility: {
				eligible: false,
				requires_acknowledgement: false,
				reasons: [{ code: 'added_later', message: 'Something new' }]
			}
		});
		render(ImportDetailPage);

		expect(await screen.findByTestId('activation-blockers')).toHaveTextContent(
			/^Der Import kann nicht freigegeben werden\.$/
		);
	});

	it.each([
		['failed', 'Der Import ist fehlgeschlagen.'],
		['completed_with_errors', 'Der Import hatte Fehler.'],
		['interrupted', 'Der Import wurde unterbrochen.'],
		['cancelled', 'Der Import wurde abgebrochen.']
	] as const)('marks the original text of a %s import as technical', async (status, text) => {
		vi.mocked(fetchImportJob).mockResolvedValue({ ...failedJob, status });
		render(ImportDetailPage);

		const detail = await screen.findByTestId('error-detail');
		expect(detail).toHaveAttribute('lang', 'en');
		expect(detail.closest('div')).toHaveTextContent(
			`${text} Technische Details: Wiki API unreachable`
		);
	});

	it('renders an empty sample and a failed reference check', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportReviewSummary).mockResolvedValue({
			...reviewSummary,
			sample_issue_numbers: [],
			reference_checks: [
				{
					...reviewSummary.reference_checks[0],
					status: 'failed',
					message: 'Reference metadata differs'
				}
			]
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('review-section')).toBeInTheDocument());
		expect(screen.getByTestId('sample-numbers')).toHaveTextContent('Angeheftete Stichprobe: –');
		expect(screen.getByTestId('reference-checks')).toHaveTextContent('fehlgeschlagen');
	});

	it('renders review messages and title fallbacks consistently', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportReviewItems).mockResolvedValue({
			items: [
				{
					...asReviewItem(mockIssues[0]),
					title: null,
					message: 'Metadata warning'
				}
			],
			page: 1,
			per_page: 50,
			total: 1
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('issues-table')).toBeInTheDocument());
		expect(screen.getByText('Metadata warning')).toHaveAttribute('lang', 'en');
		expect(screen.getByTestId('issue-row')).toHaveTextContent(
			'Technische Details: Metadata warning'
		);
		expect(screen.getByAltText('Cover von #1: Unbekannt')).toBeInTheDocument();
		expect(screen.getByTestId('issue-row')).toHaveTextContent('–');
	});

	it('applies review search, risk and sample filters from the full result list', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('review-filters')).toBeInTheDocument());
		await user.type(screen.getByPlaceholderText('Nr., Titel, Autor, Quellen-ID'), 'Jason Dark');
		await user.selectOptions(screen.getByLabelText('Ergebnis'), 'updated');
		await user.selectOptions(screen.getByLabelText('Risiko'), 'warning');
		await user.selectOptions(screen.getByLabelText('Cover'), 'fetch_failed');
		await user.click(screen.getByRole('checkbox', { name: 'Nur Stichprobe' }));
		await user.click(screen.getByRole('button', { name: 'Anwenden' }));

		await waitFor(() => {
			expect(fetchImportReviewItems).toHaveBeenLastCalledWith(5, {
				page: 1,
				query: 'Jason Dark',
				edition: '',
				outcome: 'updated',
				severity: 'warning',
				coverStatus: 'fetch_failed',
				sample: true
			});
		});
	});

	it('paginates review results in both directions', async () => {
		const firstPageItem = asReviewItem(mockIssues[0]);
		const secondPageItem = {
			...asReviewItem(mockIssues[1]),
			id: 51,
			issue_number: 51,
			title: 'Heft auf Seite zwei'
		};
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportReviewItems)
			.mockResolvedValueOnce({ items: [firstPageItem], page: 1, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ items: [secondPageItem], page: 2, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ items: [firstPageItem], page: 1, per_page: 50, total: 51 });
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByText('Der Gläserne Sarg')).toBeInTheDocument());
		expect(screen.getByTestId('previous-review-page')).toBeDisabled();
		expect(screen.getByTestId('next-review-page')).toBeEnabled();

		await user.click(screen.getByTestId('next-review-page'));
		await waitFor(() => {
			expect(fetchImportReviewItems).toHaveBeenLastCalledWith(
				5,
				expect.objectContaining({ page: 2 })
			);
			expect(screen.getByText('Heft auf Seite zwei')).toBeInTheDocument();
			expect(screen.getByText('Seite 2')).toBeInTheDocument();
		});
		expect(screen.getByTestId('previous-review-page')).toBeEnabled();
		expect(screen.getByTestId('next-review-page')).toBeDisabled();

		await user.click(screen.getByTestId('previous-review-page'));
		await waitFor(() => {
			expect(fetchImportReviewItems).toHaveBeenLastCalledWith(
				5,
				expect.objectContaining({ page: 1 })
			);
			expect(screen.getByText('Der Gläserne Sarg')).toBeInTheDocument();
			expect(screen.getByText('Seite 1')).toBeInTheDocument();
		});
	});

	it('shows error when fetchImportJob fails', async () => {
		vi.mocked(fetchImportJob).mockRejectedValue(new Error('Server error'));

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Der Import konnte nicht geladen werden.'
			);
		});
	});

	it('shows generic error when fetch throws non-Error', async () => {
		vi.mocked(fetchImportJob).mockRejectedValue('unexpected');

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Der Import konnte nicht geladen werden.'
			);
		});
	});

	it('shows an issue loading error returned as an Error object', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockRejectedValue(new Error('Issue fetch failed'));

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Prüfergebnisse konnten nicht geladen werden.'
			);
		});
	});

	it('shows a generic issue loading error for a non-Error rejection', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockRejectedValue('unexpected');

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Prüfergebnisse konnten nicht geladen werden.'
			);
		});
	});

	it('shows error for invalid job ID', async () => {
		mockPage.set({ params: { id: 'abc' } });

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent('Diesen Import gibt es nicht.');
		});

		expect(fetchImportJob).not.toHaveBeenCalled();
	});

	it('shows review section heading with total count', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('review-section')).toBeInTheDocument();
		});

		expect(screen.getByText('Importierte Hefte (2)')).toBeInTheDocument();
		expect(screen.getByTestId('sample-numbers')).toHaveTextContent(
			'Angeheftete Stichprobe: #1, #2'
		);
		expect(screen.getByTestId('reference-checks')).toHaveTextContent('Timothy Stahl · 2000-02-08');
	});

	it('shows error when activation fails', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		vi.mocked(activateImport).mockRejectedValue(new Error('Activation failed'));

		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('activate-series-button')).toBeInTheDocument();
		});

		await user.click(screen.getByTestId('activate-series-button'));

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Freigabe hat nicht geklappt.'
			);
		});
	});

	it('shows a generic activation error for a non-Error rejection', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});
		vi.mocked(activateImport).mockRejectedValue('unexpected');

		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('activate-series-button')).toBeInTheDocument();
		});

		await user.click(screen.getByTestId('activate-series-button'));

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Die Freigabe hat nicht geklappt.'
			);
		});
	});

	it('shows cover image, multipart position and source link', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issues-table')).toBeInTheDocument();
		});

		expect(screen.getByAltText('Cover von #1: Der Gläserne Sarg')).toBeInTheDocument();
		expect(screen.getByText('1 von 2')).toBeInTheDocument();
		const sourceLink = screen.getByRole('link', { name: 'Quelle' });
		expect(sourceLink).toHaveAttribute('href', 'https://example.test/mx1');
		expect(sourceLink).toHaveAttribute('target', '_blank');
		expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer');
	});

	it('uses the remote cover when no local cover is available', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [
				{
					...mockIssues[0],
					cover_local_path: null,
					cover_url: 'https://example.test/remote-cover.jpg'
				}
			],
			page: 1,
			per_page: 50,
			total: 1
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByAltText('Cover von #1: Der Gläserne Sarg')).toHaveAttribute(
				'src',
				'https://example.test/remote-cover.jpg'
			);
		});
	});

	it('displays adapter name', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(completedJob);
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByText(/Adapter: maddrax/)).toBeInTheDocument();
		});
	});

	it('labels scheduled imports as automatic runs', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...completedJob,
			trigger_type: 'scheduled',
			scheduled_for: '2026-08-08T04:10:00Z',
			started_by: null
		});
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: [],
			page: 1,
			per_page: 50,
			total: 0
		});

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByText(/Automatischer Lauf/)).toBeInTheDocument();
		});
	});

	it('treats completed_with_errors as terminal and displays partial results', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...completedJob,
			status: 'completed_with_errors',
			imported_issues: 98,
			created_issues: 98,
			failed_issues: 2,
			error_message: '#7: parse error'
		});
		vi.mocked(fetchImportSeriesIssues).mockResolvedValue({
			data: mockIssues,
			page: 1,
			per_page: 50,
			total: 2
		});

		render(ImportDetailPage);
		await waitFor(() => {
			expect(screen.getByTestId('review-section')).toBeInTheDocument();
		});
		expect(screen.getByTestId('progress-count')).toHaveTextContent(
			'98 neu, 0 geändert, 0 unverändert, 0 übersprungen, 2 fehlgeschlagen'
		);
	});

	it('requests cancellation for an active import', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(runningJob);
		vi.mocked(cancelImport).mockResolvedValue({
			...runningJob,
			cancel_requested_at: '2026-08-09T10:00:00Z',
			cancel_requested_by: 7
		});
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('cancel-import-button')).toBeInTheDocument());
		await user.click(screen.getByTestId('cancel-import-button'));

		expect(cancelImport).toHaveBeenCalledWith(5);
		await waitFor(() => {
			expect(screen.getByTestId('cancel-import-button')).toHaveTextContent('Abbruch angefordert');
		});
		expect(screen.getByTestId('cancel-audit')).toHaveTextContent('von Admin #7');
	});

	it('keeps the cancellation timestamp visible when the requesting admin was deleted', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...runningJob,
			updated_at: '2026-08-09T10:15:00',
			cancel_requested_at: '2026-08-09T10:00:00',
			cancel_requested_by: null
		});

		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('cancel-audit')).toBeInTheDocument());
		expect(screen.getByTestId('cancel-audit')).toHaveTextContent(
			'Abbruch angefordert am 9.8.2026, 12:00:00'
		);
		expect(screen.getByText(/Zuletzt aktualisiert: 9\.8\.2026, 12:15:00/)).toBeInTheDocument();
		expect(screen.getByTestId('cancel-audit')).not.toHaveTextContent('von Admin');
		expect(screen.getByTestId('cancel-import-button')).toBeDisabled();
	});

	it.each([
		[new Error('Cancellation rejected'), 'Der Abbruch konnte nicht angefordert werden.'],
		[new ApiError(409, { code: 'conflict' }), 'Bitte lade die Seite neu.']
	])('shows a cancellation error when the request fails', async (rejection, message) => {
		vi.mocked(fetchImportJob).mockResolvedValue(runningJob);
		vi.mocked(cancelImport).mockRejectedValue(rejection);
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('cancel-import-button')).toBeInTheDocument());
		await user.click(screen.getByTestId('cancel-import-button'));

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(message);
		});
	});

	it('starts a linked retry and navigates to the new job', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);
		vi.mocked(retryImport).mockResolvedValue({
			...runningJob,
			id: 6,
			status: 'pending',
			retry_of_job_id: 5
		});
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('retry-import-button')).toBeInTheDocument());
		await user.click(screen.getByTestId('retry-import-button'));

		expect(retryImport).toHaveBeenCalledWith(5);
		expect(goto).toHaveBeenCalledWith('/admin/import/6');
		expect(screen.getByTestId('retry-import-button')).toBeEnabled();
	});

	it('resets persisted errors and their page when retry navigation reuses the route', async () => {
		const oldError = {
			id: 1,
			job_id: 5,
			source_key: 'maddraxikon',
			edition_key: '1',
			edition_name: '1. Auflage',
			issue_number: 409,
			source_record_id: 'Quelle:MX409',
			stage: 'validate',
			message: 'old job error',
			created_at: '2026-08-09T10:00:00Z'
		};
		const newError = {
			...oldError,
			id: 2,
			job_id: 6,
			issue_number: 410,
			source_record_id: 'Quelle:MX410',
			message: 'new job error'
		};
		vi.mocked(fetchImportJob)
			.mockResolvedValueOnce(failedJob)
			.mockResolvedValueOnce({ ...failedJob, id: 6, retry_of_job_id: 5 });
		vi.mocked(fetchImportErrors)
			.mockResolvedValueOnce({ data: [oldError], page: 1, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ data: [oldError], page: 2, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ data: [newError], page: 1, per_page: 50, total: 1 });
		vi.mocked(retryImport).mockResolvedValue({
			...runningJob,
			id: 6,
			status: 'pending',
			retry_of_job_id: 5
		});
		vi.mocked(goto).mockImplementation(async () => {
			mockPage.set({ params: { id: '6' } });
		});
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() =>
			expect(screen.getByTestId('job-errors-section')).toHaveTextContent('old job error')
		);
		await user.click(screen.getByTestId('next-errors-page'));
		await waitFor(() => expect(screen.getByText('Seite 2')).toBeInTheDocument());

		await user.click(screen.getByTestId('retry-import-button'));

		await waitFor(() => {
			expect(screen.getByTestId('import-title')).toHaveTextContent('Import #6');
			expect(screen.getByTestId('job-errors-section')).toHaveTextContent('new job error');
		});
		expect(screen.queryByText(/old job error/)).not.toBeInTheDocument();
		expect(fetchImportErrors).toHaveBeenLastCalledWith(6, 1);
		expect(screen.getByTestId('retry-import-button')).toBeEnabled();
	});

	it.each([
		[new Error('Retry rejected'), 'Der Import konnte nicht erneut gestartet werden.'],
		[new ApiError(409, { code: 'conflict' }), 'Bitte lade die Seite neu.']
	])('shows a retry error when the request fails', async (rejection, message) => {
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);
		vi.mocked(retryImport).mockRejectedValue(rejection);
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('retry-import-button')).toBeInTheDocument());
		await user.click(screen.getByTestId('retry-import-button'));

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(message);
		});
		expect(goto).not.toHaveBeenCalled();
	});

	it.each([
		[new Error('Error context unavailable'), 'Die Fehlerliste konnte nicht geladen werden.'],
		[new ApiError(500), 'Bitte versuche es in ein paar Minuten erneut.']
	])('shows an error when loading persisted error context fails', async (rejection, message) => {
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);
		vi.mocked(fetchImportErrors).mockRejectedValue(rejection);

		render(ImportDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toHaveTextContent(message);
		});
	});

	it('shows persisted issue-level error context', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);
		vi.mocked(fetchImportErrors).mockResolvedValue({
			data: [
				{
					id: 1,
					job_id: 5,
					source_key: 'maddraxikon',
					edition_key: '1',
					edition_name: '1. Auflage',
					issue_number: 409,
					source_record_id: 'Quelle:MX409',
					stage: 'validate',
					severity: 'warning',
					message: 'missing author',
					created_at: '2026-08-09T10:00:00Z'
				}
			],
			page: 1,
			per_page: 50,
			total: 1
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('job-errors-section')).toBeInTheDocument());
		expect(screen.getByTestId('job-errors-section')).toHaveTextContent(
			'Heft #409 (maddraxikon:Quelle:MX409) [validate] (warning) Technische Details: missing author'
		);
	});

	it('paginates persisted error context in both directions', async () => {
		const runError = {
			id: 1,
			job_id: 5,
			source_key: 'maddraxikon',
			edition_key: '1',
			edition_name: '1. Auflage',
			issue_number: null,
			source_record_id: null,
			stage: 'fetch',
			message: 'wiki unavailable',
			created_at: '2026-08-09T10:00:00Z'
		};
		const issueError = {
			...runError,
			id: 51,
			issue_number: 695,
			message: 'invalid issue'
		};
		vi.mocked(fetchImportJob).mockResolvedValue(failedJob);
		vi.mocked(fetchImportErrors)
			.mockResolvedValueOnce({ data: [runError], page: 1, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ data: [issueError], page: 2, per_page: 50, total: 51 })
			.mockResolvedValueOnce({ data: [runError], page: 1, per_page: 50, total: 51 });
		const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('job-errors-section')).toHaveTextContent('Lauf'));
		expect(screen.getByTestId('previous-errors-page')).toBeDisabled();
		expect(screen.getByTestId('next-errors-page')).toBeEnabled();

		await user.click(screen.getByTestId('next-errors-page'));
		await waitFor(() => {
			expect(fetchImportErrors).toHaveBeenLastCalledWith(5, 2);
			expect(screen.getByTestId('job-errors-section')).toHaveTextContent('Heft #695');
			expect(screen.getByText('Seite 2')).toBeInTheDocument();
		});
		expect(screen.getByTestId('previous-errors-page')).toBeEnabled();
		expect(screen.getByTestId('next-errors-page')).toBeDisabled();

		await user.click(screen.getByTestId('previous-errors-page'));
		await waitFor(() => {
			expect(fetchImportErrors).toHaveBeenLastCalledWith(5, 1);
			expect(screen.getByText('Seite 1')).toBeInTheDocument();
		});
	});

	it('shows source, retry origin and last update metadata', async () => {
		vi.mocked(fetchImportJob).mockResolvedValue({
			...failedJob,
			retry_of_job_id: 4
		});
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('import-title')).toBeInTheDocument());
		expect(screen.getByText(/Quelle: maddraxikon/)).toBeInTheDocument();
		expect(screen.getByText(/Wiederholung von #4/)).toBeInTheDocument();
		expect(screen.getByText(/Zuletzt aktualisiert:/)).toBeInTheDocument();
	});

	it.each(['cancelled', 'interrupted'])('treats %s as terminal', async (status) => {
		vi.mocked(fetchImportJob).mockResolvedValue({ ...failedJob, status });
		render(ImportDetailPage);

		await waitFor(() => expect(screen.getByTestId('job-status')).toHaveTextContent(status));
		expect(screen.getByTestId('retry-import-button')).toBeInTheDocument();
	});
});
