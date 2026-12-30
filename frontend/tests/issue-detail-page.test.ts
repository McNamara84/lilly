import { fromStore, writable } from 'svelte/store';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import IssueDetailPage from '../src/routes/issues/[id]/+page.svelte';
import type { NovelReadingStatus } from '../src/lib/api/reading';
import { novelsOf, readingStatus, settle } from './fixtures/reading';
import { commentPage, novelComment, novelRating } from './fixtures/reviews';
import {
	firstSkulls,
	secondDouble,
	secondSkulls,
	sinclair,
	sinclairEntry,
	thirdMurderer,
	thirdSkulls
} from './fixtures/editions';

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

const pageOf = (id: string) => ({ params: { id }, url: new URL(`http://localhost/issues/${id}`) });
const mockPage = writable(pageOf('42'));
const pageState = fromStore(mockPage);

vi.mock('$app/state', () => ({
	get page() {
		return pageState.current;
	}
}));

const mockReading = vi.hoisted(() => ({
	fetchReadNovelIds: vi.fn(),
	fetchReadingStatus: vi.fn(),
	fetchReadingProgress: vi.fn(),
	setReadingStatus: vi.fn()
}));

vi.mock('#lib/api/reading.js', () => mockReading);

const mockFetchCollectionPhotos = vi.hoisted(() => vi.fn());

vi.mock('#lib/api/media.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/api/media.js')>();
	return {
		...original,
		fetchPhotoPolicy: async () => original.DEFAULT_PHOTO_POLICY,
		fetchCollectionPhotos: mockFetchCollectionPhotos
	};
});

const mockReviews = vi.hoisted(() => ({
	fetchNovelRating: vi.fn(),
	fetchNovelComments: vi.fn()
}));

vi.mock('#lib/api/novel-reviews.js', () => mockReviews);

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
	novels: novelsOf(42),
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
		mockFetchCollectionPhotos.mockResolvedValue([]);
		mockPage.set(pageOf('42'));
		mockFetchCollectionEntryByIssue.mockResolvedValue(null);
		mockFetchSeries.mockResolvedValue([{ id: 1, name: 'Maddrax' }]);
		mockReading.fetchReadingStatus.mockResolvedValue(readingStatus(4201, 'unread'));
		mockReviews.fetchNovelRating.mockResolvedValue(novelRating());
		mockReviews.fetchNovelComments.mockResolvedValue(commentPage());
	});

	it('shows the rating and comments of the issue that is open', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockImplementation(async (id: number) => ({
			...sampleIssue,
			id,
			novels: novelsOf(id)
		}));
		mockReviews.fetchNovelRating.mockImplementation(async (id: number) =>
			novelRating({ novel_id: id, count: id, average: 4 })
		);
		mockReviews.fetchNovelComments.mockImplementation(async (id: number) =>
			commentPage([novelComment({ novel_id: id, content: `Kommentar zu ${id}` })])
		);
		render(IssueDetailPage);
		expect(await screen.findByText('Kommentar zu 4201')).toBeInTheDocument();
		expect(await screen.findByTestId('novel-rating-summary')).toHaveTextContent('4201 Bewertungen');

		mockPage.set(pageOf('43'));
		expect(await screen.findByText('Kommentar zu 4301')).toBeInTheDocument();
		expect(await screen.findByTestId('novel-rating-summary')).toHaveTextContent('4301 Bewertungen');
		expect(screen.queryByText('Kommentar zu 4201')).not.toBeInTheDocument();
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
		mockFetchIssue.mockRejectedValue(new ApiError(500, { code: 'internal_error' }));
		render(IssueDetailPage);

		await waitFor(() => {
			expect(screen.getByTestId('error-message')).toBeInTheDocument();
		});
		expect(screen.getByTestId('error-message')).toHaveTextContent(
			'Das Heft konnte nicht geladen werden. Bitte versuche es in ein paar Minuten erneut.'
		);
	});

	it('uses the fallback message for an untyped issue failure', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockRejectedValue('untyped failure');

		render(IssueDetailPage);

		await waitFor(() =>
			expect(screen.getByTestId('error-message')).toHaveTextContent(
				'Das Heft konnte nicht geladen werden.'
			)
		);
	});

	it.each([
		['42', 'an unknown issue'],
		['abc', 'an invalid address'],
		['1.5', 'a broken number'],
		['4294967296', 'a number that no issue can have']
	])('explains that %s is %s', async (id) => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue.mockRejectedValue(new ApiError(404, { code: 'not_found' }));
		mockPage.set(pageOf(id));
		render(IssueDetailPage);

		const notice = await screen.findByTestId('issue-not-found');
		expect(notice).toHaveTextContent(
			'Dieses Heft gibt es nicht, oder seine Serie ist noch nicht freigegeben.'
		);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Heft nicht gefunden');
		expect(document.title).toBe('Heft nicht gefunden – LILLY');
		expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument();
		expect(mockFetchIssue).toHaveBeenCalledTimes(id === '42' ? 1 : 0);
	});

	it('loads the issue again after a failure', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchIssue
			.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			.mockResolvedValueOnce(sampleIssue);
		render(IssueDetailPage);
		expect(await screen.findByRole('alert')).toHaveTextContent('nicht erreichbar');
		await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
		expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Dunkle Zukunft');
		expect(screen.queryByTestId('error-message')).not.toBeInTheDocument();
		expect(document.title).toBe('Dunkle Zukunft – LILLY');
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
		const firstEntry = sinclairEntry(1, firstSkulls, {
			copy_number: null,
			edition_specified: false
		});
		const secondEntry = sinclairEntry(2, secondSkulls, {
			copy_number: 2,
			condition_grade: 'Z3',
			notes: 'Zweites Exemplar'
		});
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(firstSkulls);
		mockFetchCollectionEntryByIssue.mockResolvedValue([firstEntry, secondEntry]);
		render(IssueDetailPage);
		const user = userEvent.setup();

		const editionList = await screen.findByTestId('issue-edition-list');
		expect(editionList).toHaveTextContent('Auflage unbekannt');
		expect(editionList).toHaveTextContent('Exemplar –');
		expect(screen.getByTestId('issue-detail-number')).toHaveTextContent('Heft #58 · 1. Auflage');
		await user.click(screen.getByRole('button', { name: /Band 12 · Exemplar 2/ }));
		expect(screen.getByLabelText('Auflage')).toHaveDisplayValue('2. Auflage, Band 12, grüner Rand');
		expect(screen.getByLabelText('Notizen')).toHaveValue('Zweites Exemplar');

		await user.click(screen.getByRole('button', { name: /Weiteres Exemplar/ }));
		expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
		expect(screen.getByLabelText('Auflage')).toHaveDisplayValue('1. Auflage, Band 58');
	});

	it('changes the edition of a copy and keeps showing it', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(firstSkulls);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sinclairEntry(1, firstSkulls));
		mockUpdateCollectionEntry.mockResolvedValue(sinclairEntry(1, thirdSkulls));
		render(IssueDetailPage);
		const user = userEvent.setup();

		await user.selectOptions(await screen.findByLabelText('Auflage'), '3. Auflage, Band 7');
		await user.click(screen.getByRole('button', { name: 'Speichern' }));

		expect(mockUpdateCollectionEntry).toHaveBeenCalledWith(
			1,
			expect.objectContaining({ issue_id: thirdSkulls.id, edition_specified: true })
		);
		await waitFor(() =>
			expect(screen.getByTestId('issue-edition-list')).toHaveTextContent('Band 7 · Exemplar 1')
		);
		expect(screen.getByLabelText('Auflage')).toHaveDisplayValue('3. Auflage, Band 7');
	});

	it('adds a wish for any edition of a novel that the main edition lacks', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(thirdMurderer);
		mockAddToCollection.mockResolvedValue(
			sinclairEntry(1, thirdMurderer, { status: 'wanted', edition_specified: false })
		);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await user.click(await screen.findByRole('radio', { name: 'Gesucht' }));
		expect(screen.getByLabelText('Auflage')).toHaveDisplayValue('Jede Auflage');
		await user.click(screen.getByRole('button', { name: 'Zur Sammlung hinzufügen' }));

		expect(mockAddToCollection).toHaveBeenCalledWith(
			expect.objectContaining({ issue_id: thirdMurderer.id, edition_specified: false })
		);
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
		expect(screen.getByTestId('condition-chip-Z2')).toHaveAttribute('aria-checked', 'true');
		const owned = screen.getByRole('radio', { name: 'Vorhanden' });
		expect(owned).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByLabelText('Notizen')).toHaveValue('');

		owned.focus();
		await userEvent.keyboard('{ArrowRight}');
		expect(screen.getByRole('radio', { name: 'Doppelt' })).toHaveFocus();
		expect(owned).toHaveAttribute('aria-checked', 'false');
		expect(owned).toHaveAttribute('tabindex', '-1');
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
				notes: ''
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
				notes: 'Test note'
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
				notes: 'Test note'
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

	it('asks before a wanted issue loses its photos', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockUpdateCollectionEntry
			.mockRejectedValueOnce(new Error('Update failed'))
			.mockResolvedValueOnce({ ...sampleEntry, status: 'wanted' });
		mockFetchCollectionPhotos.mockResolvedValue([{ id: 1 }]);
		render(IssueDetailPage);
		const user = userEvent.setup();
		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1/'));

		await user.click(screen.getByRole('radio', { name: 'Gesucht' }));
		await user.click(screen.getByRole('button', { name: 'Speichern' }));
		expect(screen.getByRole('alertdialog', { name: 'Fotos löschen?' })).toHaveTextContent(
			'1 Foto wird gelöscht.'
		);
		expect(mockUpdateCollectionEntry).not.toHaveBeenCalled();
		await user.click(screen.getByRole('button', { name: 'Speichern und Fotos löschen' }));
		expect(await screen.findByTestId('confirm-error')).toHaveTextContent(
			'Das hat nicht geklappt. Bitte versuche es erneut.'
		);
		await user.click(screen.getByRole('button', { name: 'Speichern und Fotos löschen' }));
		await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

		// There is nothing left to lose.
		await user.click(screen.getByRole('button', { name: 'Speichern' }));
		expect(mockUpdateCollectionEntry).toHaveBeenCalledTimes(3);
	});

	it('calls deleteCollectionEntry when remove button is clicked', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockResolvedValue(undefined);
		mockFetchCollectionPhotos.mockResolvedValue([{ id: 1 }, { id: 2 }]);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('2/'));

		await user.click(screen.getByRole('button', { name: 'Entfernen' }));
		expect(mockDeleteCollectionEntry).not.toHaveBeenCalled();
		expect(screen.getByRole('alertdialog', { name: 'Eintrag entfernen?' })).toHaveTextContent(
			'Damit gehen die Notiz und 2 Fotos verloren.'
		);
		await user.click(screen.getByRole('button', { name: 'Eintrag entfernen' }));

		await waitFor(() => {
			expect(mockDeleteCollectionEntry).toHaveBeenCalledOnce();
		});
	});

	describe('messages', () => {
		const message = () => screen.findByTestId('entry-message');
		const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));

		async function open(entry: typeof sampleEntry | null = sampleEntry) {
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
			mockFetchCollectionEntryByIssue.mockResolvedValue(entry);
			render(IssueDetailPage);
			await screen.findByRole('button', {
				name: entry ? 'Speichern' : 'Zur Sammlung hinzufügen'
			});
		}

		it('keeps the form and the note when saving fails', async () => {
			await open({ ...sampleEntry, notes: '' });
			mockUpdateCollectionEntry.mockRejectedValueOnce(new TypeError('Failed to fetch'));
			await userEvent.type(screen.getByLabelText('Notizen'), 'Regal 3');
			await click('Speichern');
			expect(await message()).toHaveTextContent('nicht erreichbar');
			expect(screen.getByLabelText('Notizen')).toHaveValue('Regal 3');
			expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
			expect(screen.getByRole('button', { name: 'Speichern' })).toAppearBefore(await message());
			expect(screen.queryByTestId('error-message')).not.toBeInTheDocument();
		});

		it('confirms saving until another copy is chosen', async () => {
			await open();
			mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
			await click('Speichern');
			expect(await message()).toHaveTextContent('Gespeichert.');
			await click('+ Weiteres Exemplar');
			expect(screen.queryByTestId('entry-message')).not.toBeInTheDocument();
		});

		it('confirms adding and keeps the form when it fails', async () => {
			await open(null);
			mockAddToCollection
				.mockRejectedValueOnce(new TypeError('Failed to fetch'))
				.mockResolvedValueOnce(sampleEntry);
			await userEvent.type(screen.getByLabelText('Notizen'), 'Regal 3');
			await click('Zur Sammlung hinzufügen');
			expect(await message()).toHaveTextContent('nicht erreichbar');
			expect(screen.getByLabelText('Notizen')).toHaveValue('Regal 3');
			await click('Zur Sammlung hinzufügen');
			await waitFor(async () =>
				expect(await message()).toHaveTextContent('Zur Sammlung hinzugefügt.')
			);
		});

		it('does not offer a copy again that waits on the device', async () => {
			const waiting =
				'Auf diesem Gerät gespeichert. LILLY überträgt die Änderung automatisch, sobald es geht.';
			const waitingEntry = { ...sampleEntry, id: -7, sync_state: 'pending' as const };
			await open(null);
			mockAddToCollection.mockResolvedValue(waitingEntry);
			mockUpdateCollectionEntry
				.mockResolvedValueOnce(waitingEntry)
				.mockResolvedValueOnce(sampleEntry);
			await click('Zur Sammlung hinzufügen');
			expect(await message()).toHaveTextContent(waiting);
			expect(
				screen.queryByRole('button', { name: 'Zur Sammlung hinzufügen' })
			).not.toBeInTheDocument();
			// The server does not know the copy yet.
			expect(screen.queryByRole('button', { name: 'Entfernen' })).not.toBeInTheDocument();
			expect(screen.queryByTestId('photo-count')).not.toBeInTheDocument();
			expect(screen.getByText(/sobald dieses Exemplar übertragen ist/)).toBeInTheDocument();
			await click('Speichern');
			await waitFor(async () => expect(await message()).toHaveTextContent(waiting));
			await click('Speichern');
			await waitFor(async () => expect(await message()).toHaveTextContent(/^\s*Gespeichert\.$/));
		});

		it('keeps the typed note when the copy was changed elsewhere', async () => {
			await open({ ...sampleEntry, notes: '' });
			mockUpdateCollectionEntry.mockRejectedValueOnce(
				new ApiError(409, { code: 'collection_revision_conflict' })
			);
			await userEvent.type(screen.getByLabelText('Notizen'), 'Regal 3');
			await click('Speichern');
			expect(await message()).toHaveTextContent(
				'Dieses Exemplar wurde inzwischen an anderer Stelle geändert. Wähle unten rechts bei „Konflikt(e)“, welcher Stand gelten soll.'
			);
			expect(screen.getByLabelText('Notizen')).toHaveValue('Regal 3');
		});

		it.each([
			['Entfernen', async () => {}],
			[
				'Speichern',
				() => userEvent.click(screen.getByRole('radio', { name: 'Gesucht' })) as Promise<void>
			]
		])('forgets the last result when „%s“ asks a question', async (button, prepare) => {
			mockFetchCollectionPhotos.mockResolvedValue([{ id: 1 }]);
			await open();
			await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1/'));
			mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
			await click('Speichern');
			expect(await message()).toHaveTextContent('Gespeichert.');

			await prepare();
			await click(button);
			expect(screen.getByRole('alertdialog')).toBeInTheDocument();
			expect(screen.queryByTestId('entry-message')).not.toBeInTheDocument();
		});

		it('confirms the removal', async () => {
			await open();
			mockDeleteCollectionEntry.mockResolvedValue(undefined);
			await click('Entfernen');
			await click('Eintrag entfernen');
			expect(await message()).toHaveTextContent('Exemplar entfernt.');
			expect(screen.getByRole('button', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
		});

		it('confirms a change that also removes the photos', async () => {
			mockFetchCollectionPhotos.mockResolvedValue([{ id: 1 }]);
			await open();
			await waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('1/'));
			mockUpdateCollectionEntry.mockResolvedValue({ ...sampleEntry, status: 'wanted' });
			await userEvent.click(screen.getByRole('radio', { name: 'Gesucht' }));
			await click('Speichern');
			await click('Speichern und Fotos löschen');
			expect(await message()).toHaveTextContent('Gespeichert.');
		});

		it('says nothing on the next issue', async () => {
			await open();
			mockUpdateCollectionEntry.mockResolvedValue(sampleEntry);
			await click('Speichern');
			await message();
			mockPage.set(pageOf('43'));
			await waitFor(() => expect(mockFetchIssue).toHaveBeenCalledWith(43));
			await screen.findByRole('button', { name: 'Speichern' });
			expect(screen.queryByTestId('entry-message')).not.toBeInTheDocument();
		});
	});

	it('shows error when add fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockAddToCollection.mockRejectedValue(new ApiError(409, { code: 'entry_reserved_by_trade' }));
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: /Zur Sammlung hinzufügen/ }));

		await waitFor(() => {
			expect(
				screen.getByText(/^Dieses Exemplar gehört zu einem angenommenen Tausch\./)
			).toBeInTheDocument();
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

		await waitFor(() =>
			expect(
				screen.getByText('Das Heft konnte nicht hinzugefügt werden. Bitte versuche es erneut.')
			).toBeInTheDocument()
		);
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
			expect(
				screen.getByText(
					'Die Änderungen konnten nicht gespeichert werden. Bitte versuche es erneut.'
				)
			).toBeInTheDocument();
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

		await waitFor(() =>
			expect(
				screen.getByText(
					'Die Änderungen konnten nicht gespeichert werden. Bitte versuche es erneut.'
				)
			).toBeInTheDocument()
		);
	});

	it('shows error when delete fails', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		mockDeleteCollectionEntry.mockRejectedValue(
			new ApiError(409, { code: 'entry_reserved_by_trade' })
		);
		render(IssueDetailPage);
		const user = userEvent.setup();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'Entfernen' })).toBeInTheDocument();
		});

		await user.click(screen.getByRole('button', { name: 'Entfernen' }));
		await user.click(screen.getByRole('button', { name: 'Eintrag entfernen' }));

		await waitFor(() => {
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Dieses Exemplar gehört zu einem angenommenen Tausch.'
			);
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
		await user.click(screen.getByRole('button', { name: 'Eintrag entfernen' }));

		await waitFor(() =>
			expect(screen.getByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
			)
		);
		// The issue stays visible behind the question.
		expect(screen.getByTestId('issue-detail-header')).toBeInTheDocument();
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
		await user.click(screen.getByRole('button', { name: 'Eintrag entfernen' }));

		await waitFor(() => {
			// After delete, heading should switch back to "Zur Sammlung hinzufügen"
			expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
		});
		// The button that opened the question is gone.
		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toHaveFocus()
		);
	});

	it('returns the focus to the button if the entry stays', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue(sampleIssue);
		mockFetchCollectionEntryByIssue.mockResolvedValue(sampleEntry);
		render(IssueDetailPage);
		const button = await screen.findByRole('button', { name: 'Entfernen' });

		await userEvent.click(button);
		await userEvent.click(screen.getByTestId('cancel-button'));
		await settle();
		expect(button).toHaveFocus();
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
		mockReading.setReadingStatus.mockResolvedValue(readingStatus(4201, 'read'));
		render(IssueDetailPage);

		const toggle = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'false'));
		await fireEvent.click(toggle);

		await waitFor(() => expect(toggle).toBeChecked());
		expect(mockReading.setReadingStatus).toHaveBeenCalledWith(4201, 'read');
		expect(mockAddToCollection).not.toHaveBeenCalled();
	});

	it('ignores reading status and series name that arrive after switching issues', async () => {
		const lateStatus = Promise.withResolvers<NovelReadingStatus>();
		const lateSeries = Promise.withResolvers<{ id: number; name: string }[]>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation(async (id: number) =>
			id === 42
				? sampleIssue
				: { ...sampleIssue, id, series_id: 2, title: 'Anderes Heft', novels: novelsOf(id) }
		);
		mockReading.fetchReadingStatus.mockImplementation((id: number) =>
			id === 4201 ? lateStatus.promise : Promise.resolve(readingStatus(id, 'unread'))
		);
		mockFetchSeries.mockReturnValueOnce(lateSeries.promise);
		mockFetchSeries.mockResolvedValueOnce([{ id: 2, name: 'Perry Rhodan' }]);
		render(IssueDetailPage);
		await screen.findByRole('heading', { level: 1, name: 'Dunkle Zukunft' });

		mockPage.set(pageOf('43'));
		await screen.findByAltText('Cover von Perry Rhodan #42: Anderes Heft');
		const toggle = screen.getByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'false'));

		lateStatus.resolve(readingStatus(4201, 'read'));
		lateSeries.resolve([{ id: 1, name: 'Maddrax' }]);
		await settle();

		expect(toggle).not.toBeChecked();
		expect(screen.getByAltText('Cover von Perry Rhodan #42: Anderes Heft')).toBeInTheDocument();
	});

	it('ignores an issue that arrives after another one was opened', async () => {
		const late = Promise.withResolvers<typeof sampleIssue>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation((id: number) =>
			id === 42 ? late.promise : Promise.resolve({ ...sampleIssue, id, title: 'Anderes Heft' })
		);
		render(IssueDetailPage);
		await waitFor(() => expect(mockFetchIssue).toHaveBeenCalledWith(42));

		mockPage.set(pageOf('43'));
		await screen.findByRole('heading', { level: 1, name: 'Anderes Heft' });
		late.resolve(sampleIssue);
		await settle();
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Anderes Heft');
	});

	it('ignores a failure that arrives after another issue was opened', async () => {
		const late = Promise.withResolvers<typeof sampleIssue>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation((id: number) =>
			id === 42 ? late.promise : Promise.resolve({ ...sampleIssue, id, title: 'Anderes Heft' })
		);
		render(IssueDetailPage);
		await waitFor(() => expect(mockFetchIssue).toHaveBeenCalledWith(42));

		mockPage.set(pageOf('43'));
		await screen.findByRole('heading', { level: 1, name: 'Anderes Heft' });
		late.reject(new Error('Kein Netz'));
		await settle();
		expect(screen.queryByText('Kein Netz')).not.toBeInTheDocument();
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Anderes Heft');
	});

	it.each([
		['added', null, mockAddToCollection],
		['changed', sampleEntry, mockUpdateCollectionEntry]
	])(
		'keeps an entry %s late away from the issue opened in the meantime',
		async (_name, existing, request) => {
			const late = Promise.withResolvers<typeof sampleEntry>();
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
			mockFetchCollectionEntryByIssue.mockImplementation(async (id: number) =>
				id === 42 ? existing : null
			);
			request.mockReturnValue(late.promise);
			render(IssueDetailPage);
			await userEvent.click(
				await screen.findByRole('button', {
					name: existing ? 'Speichern' : 'Zur Sammlung hinzufügen'
				})
			);
			expect(request).toHaveBeenCalledOnce();

			mockPage.set(pageOf('43'));
			await waitFor(() => expect(mockFetchCollectionEntryByIssue).toHaveBeenCalledWith(43));
			await screen.findByRole('heading', { name: 'Zur Sammlung hinzufügen' });
			late.resolve({ ...sampleEntry, notes: 'Zu Heft 42' });
			await settle();
			expect(screen.getByRole('heading', { name: 'Zur Sammlung hinzufügen' })).toBeInTheDocument();
			expect(screen.getByRole('textbox', { name: 'Notizen' })).toHaveValue('');
		}
	);

	it.each([
		['adding', null, mockAddToCollection],
		['changing', sampleEntry, mockUpdateCollectionEntry]
	])(
		'keeps a late failure of %s an entry away from the issue opened in the meantime',
		async (_name, existing, request) => {
			const late = Promise.withResolvers<typeof sampleEntry>();
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
			mockFetchCollectionEntryByIssue.mockImplementation(async (id: number) =>
				id === 42 ? existing : null
			);
			request.mockReturnValue(late.promise);
			render(IssueDetailPage);
			await userEvent.click(
				await screen.findByRole('button', {
					name: existing ? 'Speichern' : 'Zur Sammlung hinzufügen'
				})
			);
			expect(request).toHaveBeenCalledOnce();

			mockPage.set(pageOf('43'));
			await waitFor(() => expect(mockFetchCollectionEntryByIssue).toHaveBeenCalledWith(43));
			await screen.findByRole('heading', { name: 'Zur Sammlung hinzufügen' });
			late.reject(new Error('Kein Netz'));
			await settle();
			expect(screen.queryByText('Kein Netz')).not.toBeInTheDocument();
		}
	);

	describe('with a question about another issue', () => {
		const notes = () => screen.getByRole('textbox', { name: 'Notizen' });

		async function askToRemoveAndGoOn(confirm: boolean) {
			mockGetAuthState.mockReturnValue(authedState());
			mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
			mockFetchCollectionEntryByIssue.mockImplementation(async (id: number) => ({
				...sampleEntry,
				id,
				issue_id: id,
				notes: `Zu Heft ${id}`
			}));
			render(IssueDetailPage);
			await userEvent.click(await screen.findByRole('button', { name: 'Entfernen' }));
			const remove = screen.getByRole('button', { name: 'Eintrag entfernen' });
			if (confirm) await userEvent.click(remove);
			mockPage.set(pageOf('43'));
			await waitFor(() => expect(notes()).toHaveValue('Zu Heft 43'));
		}

		it('does not ask it on the next issue', async () => {
			await askToRemoveAndGoOn(false);
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
			expect(mockDeleteCollectionEntry).not.toHaveBeenCalled();
		});

		it('keeps what was typed on the next issue when the removal ends late', async () => {
			const late = Promise.withResolvers<void>();
			mockDeleteCollectionEntry.mockReturnValue(late.promise);
			await askToRemoveAndGoOn(true);
			expect(mockDeleteCollectionEntry).toHaveBeenCalledExactlyOnceWith(42);

			await userEvent.type(notes(), ', neu');
			late.resolve();
			await settle();
			expect(notes()).toHaveValue('Zu Heft 43, neu');
		});
	});

	it('does not apply a late save to the issue opened in the meantime', async () => {
		const lateSave = Promise.withResolvers<NovelReadingStatus>();
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation(async (id: number) => ({
			...sampleIssue,
			id,
			novels: novelsOf(id)
		}));
		mockReading.fetchReadingStatus.mockImplementation(async (id: number) =>
			readingStatus(id, 'unread')
		);
		mockReading.setReadingStatus.mockReturnValue(lateSave.promise);
		render(IssueDetailPage);
		const first = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(first).toHaveAttribute('aria-disabled', 'false'));
		await fireEvent.click(first);

		mockPage.set(pageOf('43'));
		await waitFor(() => expect(mockReading.fetchReadingStatus).toHaveBeenCalledWith(4301));
		const second = await screen.findByRole('switch', { name: 'Gelesen' });
		await waitFor(() => expect(second).toHaveAttribute('aria-disabled', 'false'));

		lateSave.resolve(readingStatus(4201, 'read'));
		await settle();

		expect(second).not.toBeChecked();
	});

	it('shows an issue with two novels with separate status, ratings and comments', async () => {
		const novels = novelsOf(42, 'Das Leichenhaus der Lady L.', 'Die Töchter der Hölle');
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockResolvedValue({ ...sampleIssue, novels });
		mockReading.fetchReadingStatus.mockImplementation(async (id: number) =>
			readingStatus(id, id === 4201 ? 'read' : 'unread')
		);
		mockReading.setReadingStatus.mockResolvedValue(readingStatus(4202, 'read'));
		mockReviews.fetchNovelRating.mockImplementation(async (id: number) =>
			novelRating({ novel_id: id, count: id, average: 4 })
		);
		mockReviews.fetchNovelComments.mockImplementation(async (id: number) =>
			commentPage([novelComment({ id, novel_id: id, content: `Kommentar zu ${id}` })])
		);
		render(IssueDetailPage);

		for (const { id, title } of novels) {
			const rating = await screen.findByRole('region', { name: `Bewertung von „${title}“` });
			await within(rating).findByText(new RegExp(`${id}\\s+Bewertungen`));
			const comments = screen.getByRole('region', { name: `Kommentare zu „${title}“ (1)` });
			expect(comments).toHaveTextContent(`Kommentar zu ${id}`);
		}
		const ids = Array.from(document.querySelectorAll('[id]'), (element) => element.id);
		expect(new Set(ids).size).toBe(ids.length);

		const [first, second] = screen.getAllByRole('switch');
		await waitFor(() => expect(first).toBeChecked());
		expect(second).not.toBeChecked();
		await fireEvent.click(second);
		await waitFor(() => expect(second).toBeChecked());
		expect(mockReading.setReadingStatus).toHaveBeenCalledExactlyOnceWith(4202, 'read');
	});

	it('keeps status, ratings and comments when another edition of the novel is opened', async () => {
		mockGetAuthState.mockReturnValue(authedState());
		mockFetchIssue.mockImplementation(async (id: number) => ({ ...sampleIssue, id }));
		mockReading.fetchReadingStatus.mockResolvedValue(readingStatus(4201, 'read'));
		render(IssueDetailPage);
		await waitFor(() => expect(screen.getByRole('switch', { name: 'Gelesen' })).toBeChecked());

		mockPage.set(pageOf('43'));
		await waitFor(() => expect(mockFetchIssue).toHaveBeenLastCalledWith(43));
		await waitFor(() => expect(screen.getByRole('switch', { name: 'Gelesen' })).toBeChecked());
		expect(mockReading.fetchReadingStatus).toHaveBeenLastCalledWith(4201);
		expect(mockReviews.fetchNovelRating).toHaveBeenLastCalledWith(4201, true);
	});

	it('links the same novels in the other editions', async () => {
		mockGetAuthState.mockReturnValue({ isAuthenticated: false, user: null, isLoading: false });
		mockFetchIssue.mockResolvedValue(firstSkulls);
		const single = render(IssueDetailPage);

		const section = await screen.findByRole('region', { name: 'Auch erschienen als' });
		const links = within(section).getAllByRole('link');
		expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([
			['2. Auflage, Band 12', `/issues/${secondSkulls.id}`],
			['3. Auflage, Band 7', `/issues/${thirdSkulls.id}`]
		]);
		expect(section).toHaveTextContent('(grüner Rand)');
		single.unmount();

		// The others contain only one of the two novels each.
		mockFetchIssue.mockResolvedValue(secondDouble);
		const double = render(IssueDetailPage);
		const items = within(await screen.findByTestId('other-editions')).getAllByRole('listitem');
		expect(items[0]).toHaveTextContent('1. Auflage, Band 59 mit „Das Drachenpaar“');
		expect(items[1]).toHaveTextContent('3. Auflage, Band 8 mit „Der Mörder mit dem Januskopf“');
		double.unmount();

		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);
		await screen.findByTestId('issue-detail-header');
		expect(screen.queryByTestId('other-editions')).not.toBeInTheDocument();
	});

	it('leads to the series and to the neighbours in the same edition', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchSeries.mockResolvedValue([{ id: 1, name: 'Maddrax', slug: 'maddrax' }]);
		mockFetchIssue.mockResolvedValue({
			...sampleIssue,
			previous: { id: 141, issue_number: 41, issue_number_end: null },
			next: { id: 143, issue_number: 43, issue_number_end: 44 }
		});
		render(IssueDetailPage);

		const navigation = await screen.findByRole('navigation', { name: 'Hefte der Serie' });
		await waitFor(() =>
			expect(within(navigation).getByRole('link', { name: 'Maddrax' })).toHaveAttribute(
				'href',
				'/series/maddrax'
			)
		);
		expect(within(navigation).getByRole('link', { name: '← Heft #41' })).toHaveAttribute(
			'href',
			'/issues/141'
		);
		expect(within(navigation).getByRole('link', { name: 'Heft #43/44 →' })).toHaveAttribute(
			'href',
			'/issues/143'
		);
	});

	it('leads to the further edition of the issue', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchSeries.mockResolvedValue([sinclair]);
		mockFetchIssue.mockResolvedValue({ ...secondSkulls, previous: null, next: null });
		render(IssueDetailPage);

		await waitFor(() =>
			expect(screen.getByTestId('issue-series-link')).toHaveAttribute(
				'href',
				'/series/john-sinclair?edition=2'
			)
		);
		expect(screen.queryByTestId('previous-issue-link')).not.toBeInTheDocument();
		expect(screen.queryByTestId('next-issue-link')).not.toBeInTheDocument();
	});

	it('leads to all series when its own is unknown', async () => {
		mockGetAuthState.mockReturnValue(unauthState());
		mockFetchSeries.mockRejectedValue(new Error('offline'));
		// The offline copy contains no neighbours.
		mockFetchIssue.mockResolvedValue(sampleIssue);
		render(IssueDetailPage);

		const link = await screen.findByTestId('issue-series-link');
		await settle();
		expect(link).toHaveTextContent('Alle Serien');
		expect(link).toHaveAttribute('href', '/series');
		expect(screen.queryByTestId('previous-issue-link')).not.toBeInTheDocument();
		expect(screen.queryByTestId('next-issue-link')).not.toBeInTheDocument();
	});
});
