import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import SeriesStatusGrid from '#lib/components/collection/SeriesStatusGrid.svelte';
import CollectionNote from '#lib/components/collection/CollectionNote.svelte';
import type { CollectionEntry } from '#lib/api/collection.js';
import type { Issue } from '#lib/api/series.js';
import { firstDragons, firstSkulls, secondSkulls, sinclairEntry } from './fixtures/editions';
import { novelsOf } from './fixtures/reading';

function issue(id: number, issueNumber: number, title = `Heft ${issueNumber}`): Issue {
	return {
		id,
		series_id: 1,
		issue_number: issueNumber,
		title,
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
	};
}

function entry(id: number, issueId: number, status: CollectionEntry['status']): CollectionEntry {
	return {
		id,
		issue_id: issueId,
		issue_number: issueId,
		title: `Heft ${issueId}`,
		series_id: 1,
		series_name: 'Maddrax',
		series_slug: 'maddrax',
		cover_url: null,
		cover_local_path: null,
		copy_number: 1,
		condition_grade: 'Z2',
		status,
		notes: null,
		created_at: null,
		updated_at: null
	};
}

describe('SeriesStatusGrid', () => {
	it('renders all four states with text abbreviations and an accessible legend', () => {
		const issues = [issue(1, 1), issue(2, 2), issue(3, 3), issue(4, 4)];
		const entries = [entry(11, 1, 'owned'), entry(12, 2, 'duplicate'), entry(13, 3, 'wanted')];

		render(SeriesStatusGrid, { props: { issues, entries, onselect: vi.fn() } });

		expect(screen.getAllByTestId('series-status-cell').map((cell) => cell.dataset.status)).toEqual([
			'owned',
			'duplicate',
			'wanted',
			'missing'
		]);
		for (const label of ['Vorhanden', 'Doppelt/Tauschbar', 'Gesucht', 'Fehlend']) {
			expect(screen.getByText(label)).toBeInTheDocument();
		}
		expect(screen.getByLabelText('Legende der Sammlungszustände')).toBeInTheDocument();
		expect(screen.queryByTestId('legend-other_edition')).not.toBeInTheDocument();
		expect(screen.queryByTestId('edition-progress')).not.toBeInTheDocument();
	});

	it('marks novels of other editions with a text, a letter and a symbol', () => {
		const wish = sinclairEntry(2, firstDragons, { status: 'wanted', edition_specified: false });
		render(SeriesStatusGrid, {
			props: {
				issues: [firstSkulls, firstDragons],
				entries: [sinclairEntry(1, secondSkulls), wish],
				onselect: vi.fn()
			}
		});

		const [skulls, dragons] = screen.getAllByTestId('series-status-cell');
		expect(skulls).toHaveAccessibleName(
			'Heft #58 A: Die teuflischen Schädel. Status: Nur in anderer oder unbekannter Auflage. Details öffnen.'
		);
		expect(within(skulls).getByTestId('other-edition-mark')).toBeInTheDocument();
		expect(dragons).toHaveAccessibleName(/Status: Gesucht, Jede Auflage\./);
		expect(within(dragons).queryByTestId('other-edition-mark')).not.toBeInTheDocument();
		expect(screen.getByTestId('legend-other_edition')).toHaveTextContent(
			'Nur in anderer oder unbekannter Auflage'
		);
		expect(screen.getByTestId('edition-progress')).toHaveTextContent(
			'0 von 2 Heften der 1. Auflage vorhanden, 1 weitere nur in anderer oder unbekannter Auflage.'
		);
	});

	it('explains why copies of unknown edition do not count', () => {
		render(SeriesStatusGrid, {
			props: {
				issues: [firstSkulls],
				entries: [sinclairEntry(1, firstSkulls, { edition_specified: false })],
				onselect: vi.fn()
			}
		});

		expect(screen.getByTestId('edition-progress')).toHaveTextContent(
			'Exemplare unbekannter Auflage zählen zum Fortschritt der Serie, aber zu keiner einzelnen Auflage.'
		);
	});

	it('describes status and action in every cell accessible name', () => {
		render(SeriesStatusGrid, {
			props: { issues: [issue(42, 42, 'Dunkle Zukunft')], entries: [], onselect: vi.fn() }
		});

		expect(
			screen.getByRole('button', {
				name: 'Heft #42 F: Dunkle Zukunft. Status: Fehlend. Details öffnen.'
			})
		).toBeInTheDocument();
	});

	it('passes the issue, effective entry and triggering button to selection', async () => {
		const selectedIssue = issue(42, 42, 'Dunkle Zukunft');
		const selectedEntry = entry(7, 42, 'owned');
		const onselect = vi.fn();
		render(SeriesStatusGrid, {
			props: { issues: [selectedIssue], entries: [selectedEntry], onselect }
		});
		const user = userEvent.setup();

		const button = screen.getByRole('button');
		await user.click(button);

		expect(onselect).toHaveBeenCalledWith(selectedIssue, selectedEntry, button);
	});

	it('passes null for a missing entry and supports Enter and Space activation', async () => {
		const selectedIssue = issue(42, 42);
		const onselect = vi.fn();
		render(SeriesStatusGrid, { props: { issues: [selectedIssue], entries: [], onselect } });
		const user = userEvent.setup();

		const button = screen.getByRole('button');
		button.focus();
		await user.keyboard('{Enter}');

		expect(onselect).toHaveBeenCalledWith(selectedIssue, null, button);
		await user.keyboard(' ');
		expect(onselect).toHaveBeenCalledTimes(2);
	});

	it('marks completely read issues with a symbol, an accessible name and a legend entry', () => {
		const issues = [
			{ ...issue(1, 1), novels: novelsOf(1) },
			{ ...issue(2, 2), novels: novelsOf(2, 'Eins', 'Zwei') }
		];
		const props = { issues, entries: [], onselect: vi.fn() };
		const view = render(SeriesStatusGrid, { props });
		expect(screen.queryByTestId('legend-read')).not.toBeInTheDocument();
		view.unmount();

		render(SeriesStatusGrid, { props: { ...props, read_novel_ids: new Set([101, 201]) } });

		const [read, unread] = screen.getAllByTestId('series-status-cell');
		expect(read).toHaveAccessibleName(
			'Heft #1 F: Heft 1. Status: Fehlend. Gelesen. Details öffnen.'
		);
		expect(read).toHaveTextContent('✓');
		expect(unread).toHaveAccessibleName('Heft #2 F: Heft 2. Status: Fehlend. Details öffnen.');
		expect(screen.getByTestId('legend-read')).toHaveTextContent('Gelesen');
	});
});

describe('CollectionNote', () => {
	it('preserves line breaks and unicode for public display', () => {
		render(CollectionNote, { props: { note: 'Zeile 1\nGrüße 📚' } });

		const note = screen.getByTestId('collection-note');
		expect(note).toHaveTextContent('Zeile 1 Grüße 📚');
		expect(note).toHaveClass('whitespace-pre-wrap');
	});

	it('shows the default or custom empty state', () => {
		const defaultView = render(CollectionNote, { props: { note: null } });
		expect(screen.getByTestId('collection-note-empty')).toHaveTextContent(
			'Keine öffentliche Notiz.'
		);
		defaultView.unmount();

		render(CollectionNote, { props: { note: '', emptyText: 'Keine Notiz vorhanden.' } });
		expect(screen.getByTestId('collection-note-empty')).toHaveTextContent('Keine Notiz vorhanden.');
	});
});
