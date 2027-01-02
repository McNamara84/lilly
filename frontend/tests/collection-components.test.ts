import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import StatsCard from '../src/lib/components/stats/StatsCard.svelte';
import ConditionChips from '../src/lib/components/collection/ConditionChips.svelte';
import SeriesProgressBar from '../src/lib/components/collection/SeriesProgressBar.svelte';
import CoverCard from '../src/lib/components/collection/CoverCard.svelte';
import CoverGrid from '../src/lib/components/collection/CoverGrid.svelte';
import type { CollectionEntry } from '../src/lib/api/collection';
import { novelsOf } from './fixtures/reading';
import { secondDouble, secondSkulls, sinclairEntry } from './fixtures/editions';
import { entry as onlyEditionEntry } from './fixtures/offline';

function makeEntry(overrides: Partial<CollectionEntry> = {}): CollectionEntry {
	return {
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
		condition_grade: 'Z2',
		status: 'owned',
		notes: null,
		created_at: '2026-03-22T10:00:00Z',
		updated_at: '2026-03-22T10:00:00Z',
		...overrides
	};
}

// ---------------------------------------------------------------------------
// StatsCard
// ---------------------------------------------------------------------------
describe('StatsCard', () => {
	it('renders label and numeric value', () => {
		render(StatsCard, { props: { label: 'Gesamte Hefte', value: 42 } });

		expect(screen.getByTestId('stats-card')).toBeInTheDocument();
		expect(screen.getByText('Gesamte Hefte')).toBeInTheDocument();
		expect(screen.getByText('42')).toBeInTheDocument();
	});

	it('renders string value', () => {
		render(StatsCard, { props: { label: 'Fortschritt', value: '78.5%' } });

		expect(screen.getByText('78.5%')).toBeInTheDocument();
	});

	it('renders icon when provided', () => {
		render(StatsCard, { props: { label: 'Test', value: 0, icon: '📚' } });

		expect(screen.getByText('📚')).toBeInTheDocument();
	});

	it('hides icon from screen readers', () => {
		render(StatsCard, { props: { label: 'Test', value: 0, icon: '📚' } });

		const icon = screen.getByText('📚');
		expect(icon).toHaveAttribute('aria-hidden', 'true');
	});

	it('renders without icon', () => {
		render(StatsCard, { props: { label: 'Test', value: 0 } });

		expect(screen.getByTestId('stats-card')).toBeInTheDocument();
		expect(screen.queryByText('📚')).not.toBeInTheDocument();
	});
});

// ---------------------------------------------------------------------------
// ConditionChips
// ---------------------------------------------------------------------------
describe('ConditionChips', () => {
	let onchange: (grade: string) => void;

	beforeEach(() => {
		onchange = vi.fn();
	});

	it('renders exactly the five condition grades from Z0 through Z4', () => {
		render(ConditionChips, { props: { value: null, onchange } });

		expect(screen.getByTestId('condition-chips')).toBeInTheDocument();
		for (const g of ['Z0', 'Z1', 'Z2', 'Z3', 'Z4']) {
			expect(screen.getByTestId(`condition-chip-${g}`)).toBeInTheDocument();
		}
		expect(screen.queryByTestId('condition-chip-Z5')).not.toBeInTheDocument();
	});

	it('is one radio group in which the arrow keys change the grade', async () => {
		render(ConditionChips, { props: { value: 'Z2', onchange } });
		expect(screen.getByRole('radiogroup', { name: 'Zustandsbewertung' })).toBeInTheDocument();
		const tabStops = screen.getAllByRole('radio').filter((radio) => radio.tabIndex === 0);
		expect(tabStops).toEqual([screen.getByTestId('condition-chip-Z2')]);

		await userEvent.tab();
		await userEvent.keyboard('{ArrowRight}');
		expect(onchange).toHaveBeenCalledExactlyOnceWith('Z3');
		expect(screen.getByTestId('condition-chip-Z3')).toHaveFocus();
	});

	it('can be reached with the keyboard before a grade is chosen', async () => {
		render(ConditionChips, { props: { value: null, onchange } });
		await userEvent.tab();
		expect(screen.getByTestId('condition-chip-Z0')).toHaveFocus();
	});

	it('marks selected chip as checked', () => {
		render(ConditionChips, { props: { value: 'Z2', onchange } });

		expect(screen.getByTestId('condition-chip-Z2')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('condition-chip-Z0')).toHaveAttribute('aria-checked', 'false');
	});

	it('calls onchange when a chip is clicked', async () => {
		render(ConditionChips, { props: { value: 'Z2', onchange } });
		const user = userEvent.setup();

		await user.click(screen.getByTestId('condition-chip-Z4'));

		expect(onchange).toHaveBeenCalledWith('Z4');
	});

	it('disables chips when disabled prop is set', () => {
		render(ConditionChips, { props: { value: 'Z0', onchange, disabled: true } });

		expect(screen.getByTestId('condition-chip-Z0')).toBeDisabled();
		expect(screen.getByTestId('condition-chip-Z4')).toBeDisabled();
	});

	it('shows German sublabels', () => {
		render(ConditionChips, { props: { value: null, onchange } });

		expect(screen.getByText('Druckfrisch')).toBeInTheDocument();
		expect(screen.getByText('Sehr gut erhalten')).toBeInTheDocument();
		expect(screen.getByText('Gut erhalten')).toBeInTheDocument();
		expect(screen.getByText('Stärker beschädigt')).toBeInTheDocument();
		expect(screen.getByText('Stark beschädigt')).toBeInTheDocument();
	});

	it('exposes the complete condition definition accessibly', () => {
		render(ConditionChips, { props: { value: null, onchange } });

		expect(screen.getByTestId('condition-chip-Z0')).toHaveAccessibleName(
			/Z0: Druckfrisch\. Druckfrisches neues Heft ohne jegliche Mängel/
		);
		expect(screen.getByTestId('condition-chip-Z4')).toHaveAttribute(
			'title',
			expect.stringContaining('lose oder fehlende Seiten')
		);
	});

	it('has accessible fieldset label', () => {
		render(ConditionChips, { props: { value: null, onchange } });

		expect(screen.getByTestId('condition-chips')).toHaveAttribute(
			'aria-label',
			'Zustandsbewertung'
		);
	});
});

// ---------------------------------------------------------------------------
// SeriesProgressBar
// ---------------------------------------------------------------------------
describe('SeriesProgressBar', () => {
	it('renders series name and progress text', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Maddrax', owned_count: 300, total_count: 620 }
		});

		expect(screen.getByTestId('series-progress-bar')).toBeInTheDocument();
		expect(screen.getByText('Maddrax')).toBeInTheDocument();
		expect(screen.getByText(/300 von 620/)).toBeInTheDocument();
	});

	it('calculates percentage correctly', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Test', owned_count: 50, total_count: 200 }
		});

		expect(screen.getByText(/25\.0%/)).toBeInTheDocument();
	});

	it('handles zero total gracefully', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Empty', owned_count: 0, total_count: 0 }
		});

		expect(screen.getByText('Noch keine Hefte verfügbar')).toBeInTheDocument();
		expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
		expect(screen.getByTestId('progress-unavailable')).toBeInTheDocument();
	});

	it('adds the progress of each edition with a copy and explains copies of unknown edition', () => {
		const view = render(SeriesProgressBar, {
			props: {
				series_name: 'John Sinclair',
				owned_count: 3,
				total_count: 4,
				editions: [
					{
						key: '2',
						name: '2. Auflage',
						is_main: false,
						total_in_edition: 3,
						owned_count: 1,
						progress_percent: 100 / 3
					}
				],
				unknown_edition_copies: 2
			}
		});

		expect(
			screen.getByRole('progressbar', {
				name: 'John Sinclair, 2. Auflage: 1 von 3 Heften, 33.3% gesammelt'
			})
		).toBeInTheDocument();
		expect(screen.getByTestId('edition-progress-list')).toHaveTextContent('1 von 3 — 33.3%');
		expect(screen.getByTestId('edition-progress-note')).toHaveTextContent(
			'2 Exemplare unbekannter Auflage zählen nur dort und zu keiner einzelnen Auflage.'
		);
		view.unmount();

		render(SeriesProgressBar, {
			props: {
				series_name: 'John Sinclair',
				owned_count: 1,
				total_count: 4,
				unknown_edition_copies: 1
			}
		});
		expect(screen.queryByTestId('edition-progress-list')).not.toBeInTheDocument();
		expect(screen.getByTestId('edition-progress-note')).toHaveTextContent(
			'Ein Exemplar unbekannter Auflage zählt nur dort'
		);
	});

	it('distinguishes an unknown total from a known zero total', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Unknown', owned_count: 3, total_count: null }
		});

		expect(screen.getByText('3 gesammelt — Gesamtzahl unbekannt')).toBeInTheDocument();
		expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
	});

	it('renders progressbar with correct ARIA attributes', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Maddrax', owned_count: 310, total_count: 620 }
		});

		const bar = screen.getByRole('progressbar');
		expect(bar).toHaveAttribute('aria-valuemin', '0');
		expect(bar).toHaveAttribute('aria-valuemax', '100');
		expect(bar).toHaveAttribute('aria-label', 'Maddrax: 310 von 620 Heften, 50.0% gesammelt');
	});

	it('uses the backend percentage when supplied', () => {
		render(SeriesProgressBar, {
			props: {
				series_name: 'Test',
				owned_count: 10,
				total_count: 50,
				progress_percent: 19.5
			}
		});

		expect(screen.getByText(/19\.5%/)).toBeInTheDocument();
	});

	it('shows duplicate count when present', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Test', owned_count: 10, total_count: 50, duplicate_count: 3 }
		});

		expect(screen.getByText('3 Doppelte')).toBeInTheDocument();
	});

	it('hides duplicate text when count is zero', () => {
		render(SeriesProgressBar, {
			props: { series_name: 'Test', owned_count: 10, total_count: 50, duplicate_count: 0 }
		});

		expect(screen.queryByText(/Doppelte/)).not.toBeInTheDocument();
	});
});

// ---------------------------------------------------------------------------
// CoverCard
// ---------------------------------------------------------------------------
describe('CoverCard', () => {
	it.each([true, false])('loads a cover with the requested priority (%s)', (priority) => {
		render(CoverCard, {
			props: { entry: makeEntry({ cover_local_path: '/media/covers/1.jpg' }), priority }
		});
		const image = screen.getByRole('img');
		expect(image).toHaveAttribute('loading', priority ? 'eager' : 'lazy');
		if (priority) expect(image).toHaveAttribute('fetchpriority', 'high');
		else expect(image).not.toHaveAttribute('fetchpriority');
	});

	it('renders issue number and title', () => {
		render(CoverCard, { props: { entry: makeEntry() } });

		const card = screen.getByTestId('cover-card');
		expect(card).toBeInTheDocument();
		expect(screen.getByText('Dunkle Zukunft')).toBeInTheDocument();
		expect(screen.getAllByText('#42').length).toBeGreaterThanOrEqual(1);
	});

	it('shows condition badge for non-missing entries', () => {
		render(CoverCard, { props: { entry: makeEntry({ condition_grade: 'Z1' }) } });

		expect(screen.getByText('Z1')).toBeInTheDocument();
	});

	it('hides condition badge for missing entries', () => {
		render(CoverCard, { props: { entry: makeEntry({ status: 'missing' }) } });

		expect(screen.queryByText('Z2')).not.toBeInTheDocument();
	});

	it('shows "Doppelt" label for duplicate status', () => {
		render(CoverCard, { props: { entry: makeEntry({ status: 'duplicate' }) } });

		expect(screen.getByText('Doppelt')).toBeInTheDocument();
	});

	it.each([
		['pending', 'Ausstehend'],
		['conflict', 'Konflikt']
	] as const)('shows the %s synchronization state', (sync_state, label) => {
		render(CoverCard, { props: { entry: makeEntry({ sync_state }) } });

		expect(screen.getByTestId('sync-state')).toHaveTextContent(label);
	});

	it('never loads a cover from another server', () => {
		render(CoverCard, {
			props: {
				entry: makeEntry({ cover_url: 'https://example.com/cover.jpg' })
			}
		});

		expect(screen.queryByAltText(/Cover von Maddrax #42/)).not.toBeInTheDocument();
		expect(screen.getByRole('img', { name: 'Kein Cover verfügbar' })).toBeInTheDocument();
	});

	it('shows the locally stored cover', () => {
		render(CoverCard, {
			props: {
				entry: makeEntry({
					cover_url: 'https://example.com/cover.jpg',
					cover_local_path: '/local/cover.jpg'
				})
			}
		});

		const img = screen.getByAltText(/Cover von Maddrax #42/);
		expect(img).toHaveAttribute('src', '/local/cover.jpg');
	});

	it('shows placeholder when no cover is available', () => {
		render(CoverCard, { props: { entry: makeEntry() } });

		// The number appears multiple times; check it's present in the card
		const card = screen.getByTestId('cover-card');
		expect(within(card).getAllByText('#42').length).toBeGreaterThanOrEqual(1);
	});

	it('replaces a cover that fails to load and keeps the entry usable', async () => {
		render(CoverCard, { props: { entry: makeEntry({ cover_local_path: '/local/cover.jpg' }) } });
		const card = screen.getByTestId('cover-card');
		expect(card).not.toHaveAccessibleName(/Kein Cover/);

		await fireEvent.error(within(card).getByAltText(/Cover von Maddrax #42/));

		expect(card).toHaveAccessibleName(
			/^#42 Kein Cover #42 Z2 Maddrax · Heft 42 Dunkle Zukunft .* Exemplar 1$/
		);
		expect(screen.getByText('Dunkle Zukunft')).toBeInTheDocument();
	});

	it('announces the edition of a borrowed cover until that cover fails', async () => {
		render(CoverCard, {
			props: {
				entry: makeEntry({ cover_local_path: '/local/cover.jpg', cover_edition: '1. Auflage' })
			}
		});
		const card = screen.getByTestId('cover-card');
		expect(card).toHaveAccessibleName(/^Cover: 1\. Auflage #42 Z2/);

		await fireEvent.error(within(card).getByAltText(/Cover von Maddrax #42/));
		expect(card).toHaveAccessibleName(/^#42 Kein Cover #42 Z2/);
	});

	it('pales only the cover of missing entries, so that their text stays readable', async () => {
		const entry = makeEntry({ status: 'missing', cover_local_path: '/media/42.webp' });
		render(CoverCard, { props: { entry } });

		const card = screen.getByTestId('cover-card');
		const cover = within(card).getByAltText(/Cover von Maddrax #42/);
		expect(cover).toHaveClass('opacity-40');
		expect(card.querySelectorAll('.opacity-40')).toHaveLength(1);

		await fireEvent.error(cover);
		expect(within(card).getByText('Kein Cover')).toBeInTheDocument();
		expect(card.querySelector('.opacity-40')).toBeNull();
	});

	it('shows the cover of an owned copy in full', () => {
		const entry = makeEntry({ status: 'owned', cover_local_path: '/media/42.webp' });
		render(CoverCard, { props: { entry } });

		expect(screen.getByAltText(/Cover von Maddrax #42/)).not.toHaveClass('opacity-40');
	});

	it('renders with button role when interactive', () => {
		render(CoverCard, { props: { entry: makeEntry(), interactive: true } });

		const card = screen.getByTestId('cover-card');
		expect(card).toHaveAttribute('role', 'button');
		expect(card).toHaveAttribute('tabindex', '0');
	});

	it('does not have button role when not interactive', () => {
		render(CoverCard, { props: { entry: makeEntry(), interactive: false } });

		const card = screen.getByTestId('cover-card');
		expect(card).not.toHaveAttribute('role');
	});

	it('calls onclick when clicked', async () => {
		const handleClick = vi.fn();
		render(CoverCard, { props: { entry: makeEntry(), onclick: handleClick } });
		const user = userEvent.setup();

		await user.click(screen.getByTestId('cover-card'));

		expect(handleClick).toHaveBeenCalledOnce();
	});

	it('has accessible aria-label', () => {
		render(CoverCard, {
			props: { entry: makeEntry({ title: 'Dunkle Zukunft', status: 'owned' }) }
		});

		const card = screen.getByTestId('cover-card');
		expect(card.getAttribute('aria-label')).toContain('Dunkle Zukunft');
		expect(card.getAttribute('aria-label')).toContain('#42');
		expect(card.getAttribute('aria-label')).toContain('Exemplar 1');
	});

	it('keeps visible badges, title and edition together in the accessible name', () => {
		render(CoverCard, {
			props: {
				entry: makeEntry({
					status: 'duplicate',
					sync_state: 'pending',
					edition: secondSkulls.edition
				}),
				read: true
			}
		});

		expect(screen.getByTestId('cover-card')).toHaveAccessibleName(
			'#42 Kein Cover #42 Gelesen Z2 Doppelt Ausstehend Maddrax · Heft 42 Dunkle Zukunft 2. Auflage · Exemplar 1 Status: Doppelt'
		);
	});

	it('gives otherwise identical physical copies distinct accessible names', () => {
		const entries = [
			makeEntry({ id: 1, edition: secondSkulls.edition, copy_number: 1 }),
			makeEntry({ id: 2, edition: secondSkulls.edition, copy_number: 2 })
		];
		render(CoverGrid, { props: { items: entries, loading: false } });

		const cards = screen.getAllByTestId('cover-card');
		expect(cards[0]).toHaveAccessibleName(/2\. Auflage · Exemplar 1/);
		expect(cards[1]).toHaveAccessibleName(/2\. Auflage · Exemplar 2/);
	});

	it.each([
		['wanted', 'Jede Auflage'],
		['owned', 'Auflage unbekannt']
	] as const)('shows an uncertain edition of a %s entry', (status, label) => {
		render(CoverCard, {
			props: {
				entry: makeEntry({
					edition: secondSkulls.edition,
					edition_specified: false,
					copy_number: null,
					status
				})
			}
		});

		const edition = screen.getByTestId('edition-label');
		expect(edition).toHaveTextContent(`${label} (Nr. der 2. Auflage) · Exemplar –`);
		expect(screen.getByTestId('cover-card')).toHaveAccessibleName(new RegExp(label));
	});

	it('names the edition of a missing issue without a copy', () => {
		render(CoverCard, {
			props: { entry: makeEntry({ id: 0, edition: secondSkulls.edition, status: 'missing' }) }
		});

		expect(screen.getByTestId('edition-label').textContent?.trim()).toBe('2. Auflage');
	});

	it('shows both numbers of a double issue', () => {
		render(CoverCard, { props: { entry: sinclairEntry(1, secondDouble, { copy_number: 3 }) } });

		expect(screen.getByTestId('edition-label')).toHaveTextContent('2. Auflage · Exemplar 3');
		expect(screen.getByTestId('cover-card')).toHaveTextContent('#13/14');
	});

	it('does not name the edition of a series with a single one', () => {
		render(CoverCard, { props: { entry: onlyEditionEntry } });

		expect(screen.queryByTestId('edition-label')).not.toBeInTheDocument();
		expect(screen.getByTestId('cover-card')).toHaveAccessibleName(/Exemplar 1/);
	});

	it('uses medium size class by default', () => {
		render(CoverCard, { props: { entry: makeEntry() } });

		const card = screen.getByTestId('cover-card');
		expect(card.classList.contains('w-36')).toBe(true);
	});

	it('applies small size class', () => {
		render(CoverCard, { props: { entry: makeEntry(), size: 'sm' } });

		const card = screen.getByTestId('cover-card');
		expect(card.classList.contains('w-24')).toBe(true);
	});

	it('applies large size class', () => {
		render(CoverCard, { props: { entry: makeEntry(), size: 'lg' } });

		const card = screen.getByTestId('cover-card');
		expect(card.classList.contains('w-48')).toBe(true);
	});

	it.each([
		['owned', null],
		['duplicate', 'Doppelt'],
		['wanted', 'Gesucht'],
		['missing', null]
	] as const)('keeps every mark of a %s issue on the cover', (status, label) => {
		render(CoverCard, {
			props: {
				entry: makeEntry({ status, sync_state: 'pending', edition: secondSkulls.edition }),
				read: true
			}
		});

		const cover = screen.getByTestId('cover-marks');
		expect(cover).toContainElement(screen.getByTestId('sync-state'));
		expect(cover).toContainElement(screen.getByTestId('read-badge'));
		expect(cover).not.toContainElement(screen.getByTitle('Dunkle Zukunft'));
		expect(cover).not.toContainElement(screen.getByTestId('edition-label'));
		if (label) expect(within(cover).getByTestId('status-mark')).toHaveTextContent(label);
		else expect(screen.queryByTestId('status-mark')).not.toBeInTheDocument();
	});

	it('names a wish in the order of the visible marks', () => {
		render(CoverCard, {
			props: { entry: makeEntry({ status: 'wanted', condition_grade: null }) }
		});

		expect(screen.getByTestId('cover-card')).toHaveAccessibleName(
			'#42 Kein Cover #42 Gesucht Maddrax · Heft 42 Dunkle Zukunft Status: Gesucht Exemplar 1'
		);
	});

	it('renders owned status bottom bar', () => {
		render(CoverCard, { props: { entry: makeEntry({ status: 'owned' }) } });

		const card = screen.getByTestId('cover-card');
		// Owned status has a 0.5h bar at the bottom
		const bar = card.querySelector('.h-0\\.5');
		expect(bar).not.toBeNull();
	});

	it('triggers onclick on keyboard Enter', async () => {
		const handleClick = vi.fn();
		render(CoverCard, { props: { entry: makeEntry(), onclick: handleClick } });
		const user = userEvent.setup();

		const card = screen.getByTestId('cover-card');
		card.focus();
		await user.keyboard('{Enter}');

		expect(handleClick).toHaveBeenCalledOnce();
	});

	it('triggers onclick on keyboard Space', async () => {
		const handleClick = vi.fn();
		render(CoverCard, { props: { entry: makeEntry(), onclick: handleClick } });
		const user = userEvent.setup();

		const card = screen.getByTestId('cover-card');
		card.focus();
		await user.keyboard(' ');

		expect(handleClick).toHaveBeenCalledOnce();
	});

	it('displays aria-label with fehlend for missing entries', () => {
		render(CoverCard, { props: { entry: makeEntry({ status: 'missing' }) } });

		const card = screen.getByTestId('cover-card');
		expect(card.getAttribute('aria-label')).toContain('fehlend');
	});
});

// ---------------------------------------------------------------------------
// CoverGrid
// ---------------------------------------------------------------------------
describe('CoverGrid', () => {
	it('shows loading skeleton', () => {
		render(CoverGrid, { props: { items: [], loading: true } });

		expect(screen.getByTestId('cover-grid-skeleton')).toBeInTheDocument();
	});

	it('shows empty message when no items and not loading', () => {
		render(CoverGrid, { props: { items: [], loading: false } });

		expect(screen.getByTestId('cover-grid-empty')).toBeInTheDocument();
		expect(screen.getByText('Keine Hefte gefunden.')).toBeInTheDocument();
	});

	it('shows custom empty message', () => {
		render(CoverGrid, {
			props: { items: [], loading: false, empty_message: 'Sammlung leer' }
		});

		expect(screen.getByText('Sammlung leer')).toBeInTheDocument();
	});

	it('renders cover cards for items', () => {
		const items = [makeEntry({ id: 1, issue_number: 1 }), makeEntry({ id: 2, issue_number: 2 })];
		render(CoverGrid, { props: { items, loading: false } });

		expect(screen.getByTestId('cover-grid')).toBeInTheDocument();
		expect(screen.getAllByTestId('cover-card')).toHaveLength(2);
	});

	it('marks an entry as read once every novel of its issue is read', () => {
		const items = [
			makeEntry({ id: 1, novels: novelsOf(1) }),
			makeEntry({ id: 2, novels: novelsOf(2, 'Eins', 'Zwei') })
		];
		render(CoverGrid, { props: { items, read_novel_ids: new Set([101, 201]) } });

		const [first, second] = screen.getAllByTestId('cover-card');
		expect(within(first).getByTestId('read-badge')).toBeInTheDocument();
		expect(within(second).queryByTestId('read-badge')).not.toBeInTheDocument();
	});

	it('calls onselect when a card is clicked', async () => {
		const onselect = vi.fn();
		const entry = makeEntry();
		render(CoverGrid, { props: { items: [entry], loading: false, onselect } });
		const user = userEvent.setup();

		await user.click(screen.getByTestId('cover-card'));

		expect(onselect).toHaveBeenCalledWith(entry);
	});
});
