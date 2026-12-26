import { fromStore, writable } from 'svelte/store';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import IssueDetailPage from '../src/routes/issues/[id]/+page.svelte';
import type { IssueReadingStatus } from '../src/lib/api/reading';
import { readingStatus, settle } from './fixtures/reading';
import { commentPage, issueComment, issueRating } from './fixtures/reviews';

const mockGetAuthState = vi.fn();

vi.mock('#lib/stores/auth.svelte.js', () => ({
	getAuthState: () => mockGetAuthState()
}));

const mockFetchIssue = vi.fn();
const mockFetchSeries = vi.fn();

vi.mock('#lib/api/series.js', () => ({
	fetchIssue: (...args: unknown[]) => mockFetchIssue(...args),
	fetchSeries: () => mockFetchSeries()
}));

const mockFetchCollectionEntryByIssue = vi.fn();
const mockAddToCollection = vi.fn();
const mockUpdateCollectionEntry = vi.fn();
const mockDeleteCollectionEntry = vi.fn();

vi.mock('#lib/api/collection.js', () => ({
	fetchCollectionEntriesByIssue: async (...args: unknown[]) => {
		const result = await mockFetchCollectionEntryByIssue(...args);
		return Array.isArray(result) ? result : result ? [result] : [];
	},
	addToCollection: (...args: unknown[]) => mockAddToCollection(...args),
	updateCollectionEntry: (...args: unknown[]) => mockUpdateCollectionEntry(...args),
	deleteCollectionEntry: (...args: unknown[]) => mockDeleteCollectionEntry(...args)
}));

const mockPage = writable({ params: { id: '42' } });
const pageState = fromStore(mockPage);

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));

const mockReading = vi.hoisted(() => ({
	fetchReadIssueIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

const mockReviews = vi.hoisted(() => ({
	fetchIssueRating: vi.fn(),
	fetchIssueComments: vi.fn()
}));

vi.mock('#lib/api/issue-reviews.js', () => mockReviews);

vi.mock('$app/navigation', () => ({
	goto: vi.fn()
}));

vi.mock('$app/paths', () => ({
	resolve: (path: string) => (path.startsWith('/') ? path : `/${path}`)
}));

const sampleIssue = {
	id: 42,
	series_id: 1,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	cover_url: 'https://example.com/remote.jpg',
	cover_local_path: '/covers/cover.jpg',
	source_wiki_url: 'https://wiki.example.com/42',
	authors: ['Jo Zybell'],
	cycle: 'Kreuzfahrt',
	published_at: '2000-02-11',
	keywords: ['Zukunft', 'Mars'],
	cover_artists: [],
	notes: []
};

const sampleEntry = {
	id: 1,
	issue_id: 42,
	issue_number: 42,
	title: 'Dunkle Zukunft',
	series_id: 1,
	series_name: 'Maddrax',
	series_slug: 'maddrax',
	cover_url: null,
	cover_local_path: null,
	copy_number: 1,
	edition_label: null,
	condition_grade: 'Z1',
	status: 'owned',
	notes: 'Test note',
	created_at: '2026-03-22T10:00:00Z',
	updated_at: '2026-03-22T10:00:00Z'
};

function authedState() {
	return {
		isAuthenticated: true,
		user: {
			id: 1,
			email: 'test@test.com',
			display_name: 'Test',
			email_verified: true,
			role: 'user' as const
		},
		isLoading: false
	};
}

function unauthState() {
	return {
		isAuthenticated: false,
		user: null,
		isLoading: false
	};
}

describe('Issue Detail Page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockPage.set({ params: { id: '42' } });
		mockFetchCollectionEntryByIssue.mockResolvedValue(null);
		mockFetchSeries.mockResolvedValue([{ id: 1, name: 'Maddrax' }]);
		mockReading.fetchReadingStatus.mockResolvedValue(readingStatus(42, 'unread'));
		mockReviews.fetchIssueRating.mockResolvedValue(issueRating());
		mockReviews.fetchIssueComments.mockResolvedValue(commentPage());
	});

	it('shows the rating and comments of the issue that is open', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
		mockReviews.fetchIssueRating.mockImplementation(async (id: number) =>
			issueRating({ issue_id: id, count: id, average: 4 })
		);
		mockReviews.fetchIssueComments.mockImplementation(async (id: number) =>
			commentPage([issueComment({ issue_id: id, content: `Kommentar zu ${id}` })])
		);
		render(IssueDetailPage);
		expect(await screen.findByText('Kommentar zu 42')).toBeInTheDocument();
		expect(await screen.findByTestId('issue-rating-summary')).toHaveTextContent('42 Bewertungen');

		mockPage.set({ params: { id: '43' } });
		expect(await screen.findByText('Kommentar zu 43')).toBeInTheDocument();
		expect(await screen.findByTestId('issue-rating-summary')).toHaveTextContent('43 Bewertungen');
		expect(screen.queryByText('Kommentar zu 42')).not.toBeInTheDocument();
	});

	it('shows loading state initially', () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockReturnValue(new Promise(() => {}));
		render(IssueDetailPage);

		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Heft...');
	});

	it('waits for authentication initialization before loading collection-aware details', () => {
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: true });
		render(IssueDetailPage);

		expect(mockFetchIssue).not.toHaveBeenCalled();
		expect(mockFetchCollectionEntryByIssue).not.toHaveBeenCalled();
		expect(screen.getByTestId('loading-indicator')).toHaveTextContent('Lade Heft...');
	});

	it('renders issue details after loading', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-header')).toBeInTheDocument();
		});
		expect(screen.getByRole('heading', { level: 1, name: 'Dunkle Zukunft' })).toBeInTheDocument();
		expect(screen.getByText(/Heft #42/)).toBeInTheDocument();
		expect(screen.getByText('Jo Zybell')).toBeInTheDocument();
		expect(screen.getByText(/Kreuzfahrt/)).toBeInTheDocument();
	});

	it('shows the publication date unchanged west of UTC', async () => {
		vi.stubEnv('TZ', 'America/New_York');
		onTestFinished(() => void vi.unstubAllEnvs());
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		expect(await screen.findByText('11.2.2000')).toBeInTheDocument();
		expect(new Date('2000-02-11').getDate()).toBe(10);
	});

	it('renders cover image when available', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-cover')).toBeInTheDocument();
		});
		const img = screen.getByTestId('issue-detail-cover') as HTMLImageElement;
		expect(img.tagName).toBe('IMG');
		expect(img.src).toContain('cover.jpg');
	});

	it('shows the placeholder instead of a remote cover', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, cover_local_path: null });
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-cover')).toBeInTheDocument();
		});
		const cover = screen.getByTestId('issue-detail-cover');
		expect(cover.tagName).toBe('DIV');
	});

	it('renders keywords', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByText('Zukunft')).toBeInTheDocument();
		});
		expect(screen.getByText('Mars')).toBeInTheDocument();
	});

	it('shows wiki link when available', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-wiki-link')).toBeInTheDocument();
		});
		expect(screen.getByTestId('issue-detail-wiki-link')).toHaveAttribute(
			'href',
			'https://wiki.example.com/42'
		);
	});

	it('hides wiki link when not available', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, source_wiki_url: null });
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-header')).toBeInTheDocument();
		});
		expect(screen.queryByTestId('issue-detail-wiki-link')).not.toBeInTheDocument();
	});

	it('shows error on fetch failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockRejectedValue(new Error('Not found'));
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toBeInTheDocument();
		});
		expect(screen.getByText('Not found')).toBeInTheDocument();
	});

	it('uses the fallback message for an untyped issue failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockRejectedValue('untyped failure');

		render(IssueDetailPage);

		await waitFor(() =>
			expect(screen.getByTestId('error-message')).toHaveTextContent('Heft nicht gefunden')
		);
	});

	it('shows error for invalid ID', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockPage.set({ params: { id: 'abc' } });
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toBeInTheDocument();
		});
		expect(screen.getByText('Ungültige Heft-ID')).toBeInTheDocument();
		mockPage.set({ params: { id: '42' } });
	});

	it('shows collection panel for authenticated users', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-collection-panel')).toBeInTheDocument();
		});
	});

	it('hides collection panel for unauthenticated users', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-header')).toBeInTheDocument();
		});
		expect(screen.queryByTestId('issue-detail-collection-panel')).not.toBeInTheDocument();
	});

	it('shows "In deiner Sammlung" when entry exists', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByText('In deiner Sammlung')).toBeInTheDocument();
		});
		expect(screen.getByRole('button', { name: /Speichern/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument();
	});

	it('switches between physical copies and starts a new copy', async () => {
		const firstEntry = { ...sampleEntry, copy_number: null };
		const secondEntry = {
			...sampleEntry,
			id: 2,
			copy_number: 2,
			edition_label: 'Variantcover 2024',
			condition_grade: 'Z3',
			notes: 'Zweites Exemplar'
		};
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue([firstEntry, secondEntry]);
		render(IssueDetailPage);
		const user = userEvent.setup();

		const editionList = await screen.findByTestId('issue-edition-list');
		expect(editionList).toHaveTextContent('Edition nicht angegeben');
		expect(editionList).toHaveTextContent('Exemplar –');
		await user.click(screen.getByRole('button', { name: /Variantcover 2024/ }));
		expect(screen.getByTestId('detail-edition-input')).toHaveValue('Variantcover 2024');
		expect(screen.getByLabelText('Notizen')).toHaveValue('Zweites Exemplar');

		await user.click(screen.getByRole('button', { name: /Weiteres Exemplar/ }));
		expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
		expect(screen.getByTestId('detail-edition-input')).toHaveValue('');
	});

	it('Unicode-limits edition labels while accepting labels within the limit', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		const input = await screen.findByTestId('detail-edition-input');
		await fireEvent.input(input, { target: { value: '1. Auflage' } });
		expect(input).toHaveValue('1. Auflage');
		await fireEvent.input(input, { target: { value: '📚'.repeat(121) } });

		expect(Array.from((input as HTMLInputElement).value)).toHaveLength(120);
		expect(screen.getByText(/120\/120/)).toBeInTheDocument();
	});

	it('normalizes incomplete and virtual collection data to editable defaults', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue({
			...sampleEntry,
			condition_grade: null,
			status: 'missing',
			notes: null
		});

		render(IssueDetailPage);

		await waitFor(() => expect(screen.getByText('In deiner Sammlung')).toBeInTheDocument());
		expect(screen.getByTestId('condition-chip-Z2')).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('radio', { name: 'Vorhanden' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		expect(screen.getByLabelText('Notizen')).toHaveValue('');
	});

	it('still renders the issue when the optional collection lookup fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockRejectedValue(new Error('lookup failed'));

		render(IssueDetailPage);

		await waitFor(() =>
			expect(screen.getByRole('heading', { level: 1, name: 'Dunkle Zukunft' })).toBeInTheDocument()
		);
		expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
	});

	it('calls addToCollection when add button is clicked', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockAddToCollection.mockResolvedValue(sampleEntry);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ }));

		await waitFor(() => {
			expect(mockAddToCollection).toHaveBeenCalledWith({
				issue_id: 42,
				condition_grade: 'Z2',
				status: 'owned',
				notes: '',
				edition_label: ''
			});
		});
	});

	it('adds a wanted entry without inventing a physical condition', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockAddToCollection.mockResolvedValue({
			...sampleEntry,
			condition_grade: 'Z4',
			status: 'wanted'
		});
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('radio', { name: 'Gesucht' }));
		expect(screen.getByTestId('wanted-condition-hint')).toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ }));

		await waitFor(() =>
			expect(mockAddToCollection).toHaveBeenCalledWith(
				expect.objectContaining({ condition_grade: undefined, status: 'wanted' })
			)
		);
	});

	it('calls updateCollectionEntry when save button is clicked', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Speichern/ })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: /Speichern/ }));

		await waitFor(() => {
			expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(1, {
				condition_grade: 'Z1',
				status: 'owned',
				notes: 'Test note',
				edition_label: ''
			});
		});
	});

	it('updates a conditionless wanted entry without inventing a physical condition', async () => {
		const wantedEntry = {
			...sampleEntry,
			condition_grade: null,
			status: 'wanted'
		};
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(wantedEntry);
		mockUpdateCollectionEntry.mockResolvedValue(wantedEntry);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('wanted-condition-hint')).toBeInTheDocument());
		expect(screen.queryByTestId('condition-chips')).not.toBeInTheDocument();
		await user.click(screen.getByRole('button', { name: 'Speichern' }));

		await waitFor(() =>
			expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(1, {
				condition_grade: undefined,
				status: 'wanted',
				notes: 'Test note',
				edition_label: ''
			})
		);
	});

	it('does not offer photo management for a wanted entry', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue({
			...sampleEntry,
			condition_grade: null,
			status: 'wanted'
		});

		render(IssueDetailPage);

		expect(
			await screen.findByText('Eigene Fotos sind für vorhandene oder doppelte Exemplare verfügbar.')
		).toBeInTheDocument();
		expect(screen.queryByTestId('photo-uploader')).not.toBeInTheDocument();
	});

	it('sends an empty note explicitly when clearing an existing note', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockUpdateCollectionEntry.mockResolvedValue({ ...sampleEntry, notes: null });
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByLabelText('Notizen')).toHaveValue('Test note'));
		await user.clear(screen.getByLabelText('Notizen'));
		await user.click(screen.getByRole('button', { name: 'Speichern' }));

		await waitFor(() =>
			expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(
				1,
				expect.objectContaining({ notes: '' })
			)
		);
	});

	it('calls deleteCollectionEntry when remove button is clicked', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: 'Entfernen' }));

		await waitFor(() => {
			expect(mockDeleteCollectionEntry).toHaveBeenCalledOnce();
		});
	});

	it('shows error when add fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockAddToCollection.mockRejectedValue(new Error('Duplicate entry'));
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ }));

		await waitFor(() => {
			expect(screen.getByText('Duplicate entry')).toBeInTheDocument();
		});
	});

	it('uses the fallback message for an untyped add failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockAddToCollection.mockRejectedValue('untyped failure');
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ }));

		await waitFor(() => expect(screen.getByText('Fehler beim Hinzufügen')).toBeInTheDocument());
	});

	it('shows error when update fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockUpdateCollectionEntry.mockRejectedValue(new Error('Update failed'));
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Speichern/ })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: /Speichern/ }));

		await waitFor(() => {
			expect(screen.getByText('Update failed')).toBeInTheDocument();
		});
	});

	it('uses the fallback message for an untyped update failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockUpdateCollectionEntry.mockRejectedValue('untyped failure');
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('button', { name: /Speichern/ })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('button', { name: /Speichern/ }));

		await waitFor(() => expect(screen.getByText('Fehler beim Speichern')).toBeInTheDocument());
	});

	it('shows error when delete fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockRejectedValue(new Error('Delete failed'));
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: 'Entfernen' }));

		await waitFor(() => {
			expect(screen.getByText('Delete failed')).toBeInTheDocument();
		});
	});

	it('uses the fallback message for an untyped delete failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockRejectedValue('untyped failure');
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument()
		);
		await user.click(screen.getByRole('button', { name: 'Entfernen' }));

		await waitFor(() => expect(screen.getByText('Fehler beim Entfernen')).toBeInTheDocument());
	});

	it('renders issue without optional fields', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue({
			...sampleIssue,
			authors: [],
			cycle: null,
			published_at: null,
			keywords: [],
			source_wiki_url: null
		});
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByRole('heading', { level: 1, name: 'Dunkle Zukunft' })).toBeInTheDocument();
		});
		expect(screen.queryByText('Jo Zybell')).not.toBeInTheDocument();
		expect(screen.queryByText(/Zyklus/)).not.toBeInTheDocument();
	});

	it('renders trade placeholder section', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByText('Tausch-Verfügbarkeit')).toBeInTheDocument();
		});
	});

	it('renders status radio buttons in collection panel', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-collection-panel')).toBeInTheDocument();
		});
		expect(screen.getByRole('radio', { name: 'Vorhanden' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Doppelt' })).toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Gesucht' })).toBeInTheDocument();
	});

	it('shows notes textarea in collection panel', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('issue-detail-collection-panel')).toBeInTheDocument();
		});
		expect(screen.getByLabelText('Notizen')).toBeInTheDocument();
	});

	it('truncates oversized notes without splitting Unicode characters', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		await waitFor(() => expect(screen.getByLabelText('Notizen')).toBeInTheDocument());
		const textarea = screen.getByLabelText('Notizen') as HTMLTextAreaElement;
		await fireEvent.input(textarea, { target: { value: '📚'.repeat(10_001) } });

		expect(Array.from(textarea.value)).toHaveLength(10_000);
		expect(screen.getByText(/10000\/10000/)).toBeInTheDocument();
	});

	it('pre-fills condition grade from existing entry', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue({
			...sampleEntry,
			condition_grade: 'Z3',
			notes: 'My notes'
		});
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByText('In deiner Sammlung')).toBeInTheDocument();
		});
		const notesTextarea = screen.getByLabelText('Notizen') as HTMLTextAreaElement;
		expect(notesTextarea.value).toBe('My notes');
	});

	it('resets fields after successful delete', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: 'Entfernen' }));

		await waitFor(() => {
			// After delete, heading should switch back to "Zur Sammlung hinzufügen"
			expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
		});
	});

	it('describes the reference cover with series and issue', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		expect(await screen.findByAltText('Cover von Maddrax #42: Dunkle Zukunft')).toBeInTheDocument();
		expect(screen.queryByTestId('issue-detail-reading-panel')).not.toBeInTheDocument();
		expect(mockReading.fetchReadingStatus).not.toHaveBeenCalled();
	});

	it('keeps all metadata when the cover and the series name are unavailable', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchSeries.mockRejectedValue(new Error('offline'));
		render(IssueDetailPage);

		await fireEvent.error(await screen.findByAltText('Cover von #42: Dunkle Zukunft'));

		expect(screen.getByRole('img', { name: 'Kein Cover verfügbar' })).toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1, name: 'Dunkle Zukunft' })).toBeInTheDocument();
	});

	it('changes the reading status of an issue outside the collection', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockReading.setReadingStatus.mockResolvedValue(readingStatus(42, 'read'));
		render(IssueDetailPage);

		const toggle = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'false'));
		await fireEvent.click(toggle);

		await waitFor(() => expect(toggle).toBeChecked());
		expect(mockReading.setReadingStatus).toHaveBeenCalledWith(42, 'read');
		expect(mockAddToCollection).not.toHaveBeenCalled();
	});

	it('ignores reading status and series name that arrive after switching issues', async () => {
		const lateStatus = Promise.withResolvers<IssueReadingStatus>();
		const lateSeries = Promise.withResolvers<{ id: number; name: string }[]>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation(async (id: number) =>
			id === 42 ? sampleIssue : { ...sampleIssue, id, series_id: 2, title: 'Anderes Heft' }
		);
		mockReading.fetchReadingStatus.mockImplementation((id: number) =>
			id === 42 ? lateStatus.promise : Promise.resolve(readingStatus(id, 'unread'))
		);
		mockFetchSeries.mockReturnValueOnce(lateSeries.promise);
		mockFetchSeries.mockResolvedValueOnce([{ id: 2, name: 'Perry Rhodan' }]);
		render(IssueDetailPage);
		await screen.findByRole('heading', { level: 1, name: 'Dunkle Zukunft' });

		mockPage.set({ params: { id: '43' } });
		await screen.findByAltText('Cover von Perry Rhodan #42: Anderes Heft');
		const toggle = screen.getByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'false'));

		lateStatus.resolve(readingStatus(42, 'read'));
		lateSeries.resolve([{ id: 1, name: 'Maddrax' }]);
		await settle();

		expect(toggle).not.toBeChecked();
		expect(screen.getByAltText('Cover von Perry Rhodan #42: Anderes Heft')).toBeInTheDocument();
	});

	it('does not apply a late save to the issue opened in the meantime', async () => {
		const lateSave = Promise.withResolvers<IssueReadingStatus>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
		mockReading.fetchReadingStatus.mockImplementation(async (id: number) =>
			readingStatus(id, 'unread')
		);
		mockReading.setReadingStatus.mockReturnValue(lateSave.promise);
		render(IssueDetailPage);
		const first = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(first).toHaveAttribute('aria-disabled', 'false'));
		await fireEvent.click(first);

		mockPage.set({ params: { id: '43' } });
		await waitFor(() => expect(mockReading.fetchReadingStatus).toHaveBeenCalledWith(43));
		const second = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(second).toHaveAttribute('aria-disabled', 'false'));

		lateSave.resolve(readingStatus(42, 'read'));
		await settle();

		expect(second).not.toBeChecked();
	});
});
