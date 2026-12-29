import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/errors/index.js';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import IssueCover from '../src/lib/components/collection/IssueCover.svelte';
import ReadingProgressBar from '../src/lib/components/collection/ReadingProgressBar.svelte';
import ReadingStatus from '../src/lib/components/collection/ReadingStatus.svelte';
import ReadingToggle from '../src/lib/components/collection/ReadingToggle.svelte';
import { novelsOf, readingProgress, readingStatus } from './fixtures/reading';

const mocks = vi.hoisted(() => ({ online: true, setReadingStatus: vi.fn() }));

vi.mock('#lib/api/reading.js', () => ({ setReadingStatus: mocks.setReadingStatus }));
vi.mock('#lib/offline/status.svelte.js', () => ({
	getOfflineStatus: () => ({ online: mocks.online })
}));

describe('ReadingToggle', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.online = true;
	});

	it.each([
		[false, 'read'],
		[true, 'unread']
	] as const)('switches a status of %s to %s', async (read, next) => {
		const saved = readingStatus(42, next);
		mocks.setReadingStatus.mockResolvedValue(saved);
		const onsaved = vi.fn();
		render(ReadingToggle, { props: { novel_id: 42, read, onsaved } });

		const toggle = screen.getByRole('switch', { name: 'Gelesen' });
		expect(toggle).toHaveAttribute('aria-checked', String(read));
		await userEvent.click(toggle);

		expect(mocks.setReadingStatus).toHaveBeenCalledExactlyOnceWith(42, next);
		expect(onsaved).toHaveBeenCalledExactlyOnceWith(saved);
	});

	it('sends one request while a change is being saved and keeps focus', async () => {
		const pending = Promise.withResolvers<ReturnType<typeof readingStatus>>();
		mocks.setReadingStatus.mockReturnValue(pending.promise);
		const onsaved = vi.fn();
		render(ReadingToggle, { props: { novel_id: 42, read: false, onsaved } });
		const toggle = screen.getByTestId('reading-toggle');

		await userEvent.click(toggle);
		await userEvent.click(toggle);
		expect(toggle).toHaveAttribute('aria-disabled', 'true');
		expect(toggle).toHaveFocus();
		pending.resolve(readingStatus(42, 'read'));

		await vi.waitFor(() => expect(onsaved).toHaveBeenCalledOnce());
		expect(mocks.setReadingStatus).toHaveBeenCalledOnce();
		expect(toggle).toHaveAttribute('aria-disabled', 'false');
	});

	it.each([
		[
			new ApiError(404, { code: 'not_found' }),
			'Der Lesestatus konnte nicht gespeichert werden. Das gibt es nicht mehr.'
		],
		[new TypeError('Failed to fetch'), 'LILLY ist gerade nicht erreichbar.'],
		['untyped', 'Der Lesestatus konnte nicht gespeichert werden.']
	])('reports a failed change without changing the status', async (cause, message) => {
		mocks.setReadingStatus.mockRejectedValue(cause);
		const onsaved = vi.fn();
		render(ReadingToggle, { props: { novel_id: 42, read: false, onsaved } });

		await userEvent.click(screen.getByTestId('reading-toggle'));

		expect(await screen.findByRole('alert')).toHaveTextContent(message);
		expect(screen.getByTestId('reading-toggle')).toHaveAttribute('aria-checked', 'false');
		expect(onsaved).not.toHaveBeenCalled();
	});
});

describe('ReadingStatus', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.online = true;
	});

	it('names each novel of an issue that contains several', async () => {
		mocks.setReadingStatus.mockResolvedValue(readingStatus(4202, 'read'));
		const onsaved = vi.fn();
		const novels = novelsOf(42, 'Das Leichenhaus der Lady L.', 'Die Töchter der Hölle');
		render(ReadingStatus, { props: { novels, read_novel_ids: new Set([4201]), onsaved } });

		const first = screen.getByRole('switch', { name: 'Gelesen: Das Leichenhaus der Lady L.' });
		const second = screen.getByRole('switch', { name: 'Gelesen: Die Töchter der Hölle' });
		expect(first).toBeChecked();
		expect(second).not.toBeChecked();
		expect(second).toHaveAccessibleDescription(/sobald du alle Romane gelesen hast/);
		await userEvent.click(second);

		expect(mocks.setReadingStatus).toHaveBeenCalledExactlyOnceWith(4202, 'read');
		expect(onsaved).toHaveBeenCalledOnce();
	});

	it('explains missing novels of an issue that an earlier version stored', () => {
		render(ReadingStatus, { props: { read_novel_ids: new Set<number>(), onsaved: vi.fn() } });

		expect(screen.queryByRole('switch')).not.toBeInTheDocument();
		expect(screen.getByTestId('reading-hint')).toHaveTextContent('gerade nicht verfügbar');
	});

	it.each([
		[false, new Set([4201]), 'Der Lesestatus benötigt eine Internetverbindung.'],
		[true, null, 'Der Lesestatus ist gerade nicht verfügbar.']
	])('explains why it is unavailable (online: %s)', async (online, read_novel_ids, hint) => {
		mocks.online = online;
		render(ReadingStatus, { props: { novels: novelsOf(42), read_novel_ids, onsaved: vi.fn() } });

		const toggle = screen.getByTestId('reading-toggle');
		expect(toggle).toHaveAccessibleDescription(hint);
		await userEvent.click(toggle);
		expect(mocks.setReadingStatus).not.toHaveBeenCalled();
	});
});

describe('ReadingProgressBar', () => {
	it('shows counts, percentage and an accessible progress bar', () => {
		render(ReadingProgressBar, { props: readingProgress({ read_count: 0, progress_percent: 0 }) });

		expect(screen.getByText('0 von 4 gelesen — 0.0%')).toBeInTheDocument();
		const bar = screen.getByRole('progressbar', {
			name: 'Lesefortschritt Maddrax: 0 von 4 erschienenen Romanen, 0.0% gelesen'
		});
		expect(bar).toHaveAttribute('aria-valuenow', '0');
	});

	it('explains a series without published novels instead of calculating a percentage', () => {
		render(ReadingProgressBar, {
			props: readingProgress({ read_count: 0, published_count: 0, progress_percent: null })
		});

		expect(screen.getByText('Noch keine erschienenen Romane bekannt')).toBeInTheDocument();
		expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
	});
});

describe('IssueCover', () => {
	const props = {
		src: '/media/1.jpg',
		issue_number: 42,
		title: 'Dunkle Zukunft',
		series_name: 'Maddrax',
		class: 'h-36 w-24',
		testid: 'cover'
	};

	it('identifies series and issue in the image description', () => {
		render(IssueCover, { props });

		expect(screen.getByAltText('Cover von Maddrax #42: Dunkle Zukunft')).toHaveClass(
			'h-36',
			'w-24'
		);
	});

	it.each([null, undefined, ''])('shows a placeholder of the same size without a cover', (src) => {
		render(IssueCover, { props: { ...props, src } });

		const placeholder = screen.getByRole('img', { name: 'Kein Cover verfügbar' });
		expect(placeholder).toHaveClass('h-36', 'w-24');
		expect(placeholder).toHaveTextContent('#42 Kein Cover');
	});

	it('names both numbers of a double issue', () => {
		render(IssueCover, { props: { ...props, src: null, issue_number_end: 43 } });

		expect(screen.getByRole('img', { name: 'Kein Cover verfügbar' })).toHaveTextContent(
			'#42/43 Kein Cover'
		);
	});

	it.each(['1. Auflage', 'Gespenster-Krimi 66'])(
		'names %s as the origin of a cover',
		async (cover_edition) => {
			const view = render(IssueCover, { props: { ...props, cover_edition } });

			const note = screen.getByText(`Cover: ${cover_edition}`);
			expect(screen.getByTestId('cover')).toHaveAttribute('src', '/media/1.jpg');
			// The note must not change the size, or the layout would shift.
			expect(note.parentElement).toHaveClass('h-36', 'w-24');
			expect(note.parentElement).toContainElement(screen.getByTestId('cover'));

			await fireEvent.error(screen.getByTestId('cover'));
			expect(screen.getByRole('img', { name: 'Kein Cover verfügbar' })).toBeInTheDocument();
			expect(screen.queryByText(/^Cover:/)).not.toBeInTheDocument();

			await view.rerender({ ...props, cover_edition: null });
			expect(screen.queryByText(/^Cover:/)).not.toBeInTheDocument();
		}
	);

	it('replaces a broken image and tries a new source again', async () => {
		const view = render(IssueCover, { props });

		await fireEvent.error(screen.getByTestId('cover'));
		expect(screen.getByRole('img', { name: 'Kein Cover verfügbar' })).toBeInTheDocument();

		await view.rerender({ ...props, src: '/media/2.jpg' });
		expect(screen.getByTestId('cover')).toHaveAttribute('src', '/media/2.jpg');
	});
});
