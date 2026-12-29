import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { UserError } from '#lib/errors/index.js';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import IssueDetailSheet from '../src/lib/components/collection/IssueDetailSheet.svelte';
import type { Issue } from '#lib/api/series.js';
import type { CollectionEntry, CollectionEntryForm } from '#lib/api/collection.js';
import { DEFAULT_PHOTO_POLICY } from '#lib/api/media.js';
import { activateWaitingServiceWorker } from '#lib/offline/pwa.svelte.js';
import { clickAt, clickBeside, forceClosed, pressEscape } from './fixtures/dialog';
import {
	pressBack,
	renderedAddress,
	setTestURL,
	testPage
} from '../test-support/navigation.svelte.js';
import { mockWaitingUpdate } from './fixtures/pwa-update';
import { firstSkulls, secondSkulls, sinclairEntry, thirdSkulls } from './fixtures/editions';
import { entry as onlyEditionEntry, issue as onlyEditionIssue } from './fixtures/offline';

const sampleIssue: Issue = {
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
	part_number: null,
	part_total: null,
	keywords: ['Zukunft'],
	cover_artists: [],
	notes: []
};

const sampleEntry: CollectionEntry = {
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
	condition_grade: 'Z3',
	status: 'duplicate',
	notes: 'My note',
	created_at: '2026-03-22T10:00:00Z',
	updated_at: '2026-03-22T10:00:00Z'
};

vi.mock('$app/state', async () => {
	const { testPage } = await import('../test-support/navigation.svelte.js');
	return { page: testPage };
});

vi.mock('$app/navigation', async () => {
	const { testGoto } = await import('../test-support/navigation.svelte.js');
	return { goto: testGoto };
});

const mockFetchCollectionPhotos = vi.hoisted(() => vi.fn());

vi.mock('#lib/api/media.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/media.js')>()),
	fetchPhotoPolicy: async () => DEFAULT_PHOTO_POLICY,
	fetchCollectionPhotos: mockFetchCollectionPhotos
}));

describe('IssueDetailSheet', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each(['notes', 'edition', 'status', 'condition'])(
		'protects unsaved %s changes from a same-tab update',
		async (field) => {
			const update = mockWaitingUpdate();
			render(IssueDetailSheet, {
				props: {
					issue: firstSkulls,
					collection_entry: sinclairEntry(1, firstSkulls, { status: 'duplicate' }),
					onclose,
					onsave
				}
			});
			const user = userEvent.setup();
			if (field === 'notes') await user.type(screen.getByTestId('notes-textarea'), ' unsaved');
			else if (field === 'edition')
				await user.selectOptions(screen.getByTestId('edition-select'), 'Auflage unbekannt');
			else if (field === 'status') await user.click(screen.getByTestId('status-owned'));
			else await user.click(screen.getByTestId('condition-chip-Z1'));
			await activateWaitingServiceWorker();
			expect(update.confirm).toHaveBeenCalledOnce();
			expect(update.postMessage).not.toHaveBeenCalled();
		}
	);

	it('keeps a submitted editor dirty until persisted props arrive', async () => {
		const update = mockWaitingUpdate();
		const view = render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
		});
		await fireEvent.input(screen.getByTestId('notes-textarea'), {
			target: { value: 'Unsaved note' }
		});
		await userEvent.click(screen.getByTestId('save-button'));
		await activateWaitingServiceWorker();
		expect(update.postMessage).not.toHaveBeenCalled();
		expect(screen.getByTestId('notes-textarea')).toHaveValue('Unsaved note');
		await view.rerender({
			collection_entry: { ...sampleEntry, notes: 'Unsaved note' }
		});
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});

	it.each(['missing', 'wanted'] as const)(
		'treats empty optional fields on a %s entry as clean until edited',
		async (status) => {
			const update = mockWaitingUpdate();
			render(IssueDetailSheet, {
				props: {
					issue: sampleIssue,
					collection_entry: {
						...sampleEntry,
						status,
						condition_grade: null,
						notes: null
					},
					onclose,
					onsave
				}
			});
			await activateWaitingServiceWorker();
			expect(update.confirm).not.toHaveBeenCalled();
			expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
			update.postMessage.mockClear();
			await fireEvent.input(screen.getByTestId('notes-textarea'), {
				target: { value: 'Variantcover' }
			});
			await activateWaitingServiceWorker();
			expect(update.confirm).toHaveBeenCalledOnce();
			expect(update.postMessage).not.toHaveBeenCalled();
		}
	);

	it('releases update protection when a dirty sheet is closed', async () => {
		const update = mockWaitingUpdate();
		const view = render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		await userEvent.click(screen.getByTestId('status-wanted'));
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		await view.rerender({ issue: null });
		await activateWaitingServiceWorker();
		expect(update.confirm).toHaveBeenCalledOnce();
		expect(update.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});
	let onclose: () => void;
	let onsave: (data: CollectionEntryForm) => Promise<void>;
	let ondelete: () => Promise<void>;

	beforeEach(() => {
		onclose = vi.fn();
		onsave = vi.fn(async () => {});
		ondelete = vi.fn(async () => {});
		mockFetchCollectionPhotos.mockResolvedValue([]);
	});

	it('does not render when issue is null', () => {
		render(IssueDetailSheet, {
			props: { issue: null, collection_entry: null, onclose, onsave }
		});

		expect(screen.queryByTestId('issue-detail-sheet')).not.toBeInTheDocument();
	});

	it('renders sheet when issue is provided', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		expect(screen.getByTestId('issue-detail-sheet')).toBeInTheDocument();
		expect(screen.getByText('Dunkle Zukunft')).toBeInTheDocument();
		expect(screen.getByText('#42')).toBeInTheDocument();
	});

	describe('as a modal dialog', () => {
		const sheet = () => screen.getByTestId<HTMLDialogElement>('issue-detail-sheet');

		beforeEach(() => {
			render(IssueDetailSheet, {
				props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
			});
		});

		it('opens modally and starts on the close button', () => {
			expect(sheet()).toBe(screen.getByRole('dialog', { name: 'Dunkle Zukunft' }));
			expect(sheet().open).toBe(true);
			const close = screen.getByRole('button', { name: 'Heftdetails schließen' });
			expect(close).toBe(screen.getByTestId('sheet-close-button'));
			expect(close).toHaveFocus();
		});

		it.each([
			['the close button', () => userEvent.click(screen.getByTestId('sheet-close-button'))],
			['Escape', () => pressEscape(sheet())],
			['a click beside it', () => clickBeside(sheet())]
		])('closes with %s', async (_name, close) => {
			await close();
			expect(onclose).toHaveBeenCalledOnce();
		});

		it('leaves the removal of the dialog to its page', async () => {
			// Otherwise the content would stay in the page, only hidden.
			await pressEscape(sheet());
			expect(sheet().open).toBe(true);
		});

		it('stays open when a press on its empty space ends there', async () => {
			// On large screens the sheet is higher than its content.
			const content = sheet().firstElementChild as HTMLElement;
			expect(sheet().children).toHaveLength(1);
			expect(content).toHaveClass('min-h-full');
			await fireEvent.pointerDown(content);
			await fireEvent.click(content);
			expect(onclose).not.toHaveBeenCalled();
		});

		it('stays open when the photo selection is cancelled', async () => {
			const picker = await screen.findByTestId('photo-file-input');
			// This event bubbles, unlike the one of the dialog itself.
			await fireEvent(picker, new Event('cancel', { bubbles: true }));
			expect(onclose).not.toHaveBeenCalled();
		});

		it('stays open when a text selection ends beside it', async () => {
			await fireEvent.pointerDown(screen.getByTestId('notes-textarea'));
			// The browser reports the common ancestor of both positions.
			await fireEvent.click(sheet());
			expect(onclose).not.toHaveBeenCalled();
		});
	});

	describe('unsaved changes', () => {
		const sheet = () => screen.getByTestId<HTMLDialogElement>('issue-detail-sheet');
		const question = () => screen.queryByRole('alertdialog', { name: 'Änderungen verwerfen?' });
		const secondCopy = { ...sampleEntry, id: 2, copy_number: 2 };
		let onselectentry: (entry: CollectionEntry) => void;
		let onaddcopy: () => void;

		/** Waits for the entry in the history, which "back" would otherwise miss. */
		async function openSheet() {
			setTestURL('/collection');
			onselectentry = vi.fn();
			onaddcopy = vi.fn();
			onclose = vi.fn(() => void view.rerender({ issue: null }));
			const view = render(IssueDetailSheet, {
				props: {
					issue: sampleIssue,
					collection_entry: sampleEntry,
					collection_entries: [sampleEntry, secondCopy],
					onclose,
					onselectentry,
					onaddcopy,
					onsave
				}
			});
			await waitFor(() => expect(testPage.state.layer).toBeTruthy());
		}

		const changeNotes = () =>
			fireEvent.input(screen.getByTestId('notes-textarea'), { target: { value: 'New note' } });
		const isClosed = () => expect(onclose).toHaveBeenCalledOnce();

		const actions: [string, () => Promise<unknown>, () => void][] = [
			[
				'the close button',
				() => userEvent.click(screen.getByTestId('sheet-close-button')),
				isClosed
			],
			['Escape', () => pressEscape(sheet()), isClosed],
			['a click beside the details', () => clickBeside(sheet()), isClosed],
			['going back', () => pressBack(), isClosed],
			[
				'another copy',
				() => userEvent.click(screen.getAllByTestId('edition-entry-option')[1]),
				() => expect(onselectentry).toHaveBeenCalledExactlyOnceWith(secondCopy)
			],
			[
				'an additional copy',
				() => userEvent.click(screen.getByTestId('add-copy-button')),
				() => expect(onaddcopy).toHaveBeenCalledOnce()
			]
		];

		it.each(actions)('asks before %s discards them', async (_name, act, isDone) => {
			await openSheet();
			await changeNotes();
			await act();
			await waitFor(() => expect(question()).toBeInTheDocument());
			expect(question()).toHaveAccessibleDescription(
				'Deine Änderungen an diesem Heft sind noch nicht gespeichert.'
			);
			await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
			await waitFor(() => expect(question()).not.toBeInTheDocument());
			expect(sheet().open).toBe(true);
			expect(screen.getByTestId('notes-textarea')).toHaveValue('New note');
			for (const callback of [onclose, onselectentry, onaddcopy]) {
				expect(callback).not.toHaveBeenCalled();
			}
			await waitFor(() => expect(testPage.state.layer).toBeTruthy());

			// The second time, too.
			await act();
			await waitFor(() => expect(question()).toBeInTheDocument());
			await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
			isDone();
			await waitFor(() => expect(question()).not.toBeInTheDocument());
		});

		it.each(actions)('does not ask without changes: %s', async (_name, act, isDone) => {
			await openSheet();
			await act();
			await waitFor(isDone);
			expect(question()).not.toBeInTheDocument();
		});

		it('does not ask when the chosen copy is chosen again', async () => {
			await openSheet();
			await changeNotes();
			await userEvent.click(screen.getAllByTestId('edition-entry-option')[0]);
			expect(question()).not.toBeInTheDocument();
			expect(screen.getByTestId('notes-textarea')).toHaveValue('New note');
		});

		it('keeps them when the browser closes the dialog on its own', async () => {
			await openSheet();
			await changeNotes();
			const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
			await forceClosed(sheet());
			await waitFor(() => expect(question()).toBeInTheDocument());
			expect(sheet().open).toBe(true);
			// The last one lies on top, and only that one can be used.
			expect(showModal.mock.contexts).toEqual([sheet(), question()]);
			expect(screen.getByTestId('notes-textarea')).toHaveValue('New note');
			expect(onclose).not.toHaveBeenCalled();
		});

		it.each([
			// Different places, because the first test ends less than a double click earlier.
			['the close button', 50, () => screen.getByTestId('sheet-close-button')],
			[
				'Verwerfen',
				150,
				async () => {
					await changeNotes();
					await pressEscape(sheet());
					return screen.getByRole('button', { name: 'Verwerfen' });
				}
			]
		])('keeps a second click on %s away from the page behind', async (_name, x, prepare) => {
			await openSheet();
			await clickAt(await prepare(), x, 50);
			await waitFor(() => expect(screen.queryByTestId('issue-detail-sheet')).toBeNull());
			const behind = vi.fn();
			document.body.addEventListener('click', behind);
			await clickAt(document.body, x, 50);
			document.body.removeEventListener('click', behind);
			expect(behind).not.toHaveBeenCalled();
		});

		it('asks again before the browser has reported the end of the last question', async () => {
			await openSheet();
			await changeNotes();
			await pressEscape(sheet());
			const first = question() as HTMLDialogElement;
			// Browsers hide a dialog at once, but its event follows a moment later.
			first.close = () => first.removeAttribute('open');
			await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
			expect(question()).toBeNull();

			await pressEscape(sheet());
			await fireEvent(first, new Event('close'));
			expect(question()).toBeInTheDocument();

			await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
			expect(onclose).toHaveBeenCalledOnce();
		});

		it('closes completely when the browser closes the dialog without changes', async () => {
			await openSheet();
			sheet().close();
			await waitFor(isClosed);
		});

		it('leaves no entry in the history', async () => {
			await openSheet();
			await userEvent.click(screen.getByTestId('sheet-close-button'));
			await waitFor(() => expect(testPage.state.layer).toBeUndefined());
		});
	});

	it('shows "Hinzufügen" button when no collection entry', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		expect(screen.getByTestId('save-button')).toHaveTextContent('Hinzufügen');
	});

	it('shows "Speichern" button when editing existing entry', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
		});

		expect(screen.getByTestId('save-button')).toHaveTextContent('Speichern');
	});

	it('edits a copy that was added offline and is not sent yet', async () => {
		render(IssueDetailSheet, {
			props: {
				issue: firstSkulls,
				collection_entry: sinclairEntry(-5, firstSkulls, { edition_specified: false }),
				onclose,
				onsave,
				ondelete
			}
		});

		expect(screen.getByTestId('edition-select')).toHaveDisplayValue('Auflage unbekannt');
		// The server does not know the copy yet.
		expect(screen.queryByTestId('delete-button')).not.toBeInTheDocument();
		expect(screen.getByText(/^Speichere das Exemplar zuerst/)).toBeInTheDocument();
		expect(screen.getByTestId('save-button')).toHaveTextContent('Speichern');
		await userEvent.setup().click(screen.getByTestId('save-button'));
		expect(onsave).toHaveBeenCalledWith({ condition_grade: 'Z2', status: 'owned', notes: '' });
	});

	it('shows delete button when editing with ondelete', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave, ondelete }
		});

		expect(screen.getByTestId('delete-button')).toBeInTheDocument();
		expect(screen.getByTestId('delete-button')).toHaveTextContent('Entfernen');
	});

	it('hides delete button when adding', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave, ondelete }
		});

		expect(screen.queryByTestId('delete-button')).not.toBeInTheDocument();
	});

	describe('saving', () => {
		const button = () => screen.getByTestId('save-button');

		function open(collection_entry: CollectionEntry | null = null) {
			return render(IssueDetailSheet, {
				props: {
					issue: sampleIssue,
					collection_entry,
					collection_entries: [sampleEntry],
					onselectentry: vi.fn(),
					onaddcopy: vi.fn(),
					onclose,
					onsave,
					ondelete
				}
			});
		}

		afterEach(() => {
			vi.useRealTimers();
		});

		it.each([
			['a double click', () => userEvent.dblClick(button())],
			[
				'pressing Enter twice',
				() => {
					button().focus();
					return userEvent.keyboard('{Enter}{Enter}');
				}
			]
		])('adds one copy on %s', async (_name, act) => {
			const saving = Promise.withResolvers<void>();
			onsave = vi.fn(() => saving.promise);
			open();
			await act();
			expect(onsave).toHaveBeenCalledOnce();
			expect(button()).toBeDisabled();
			expect(button()).toHaveTextContent('Wird gespeichert …');
			saving.resolve();
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
		});

		// Otherwise the second click of a double click would open the issue behind the sheet.
		it('stays closed for input until a double click is over', async () => {
			vi.useFakeTimers();
			open(sampleEntry);
			const notes = screen.getByTestId('notes-textarea');
			await fireEvent.input(notes, { target: { value: 'New note' } });
			await fireEvent.click(button());
			await vi.advanceTimersByTimeAsync(299);
			for (const id of ['delete-button', 'edition-entry-option', 'add-copy-button']) {
				expect(screen.getByTestId(id)).toBeDisabled();
			}
			expect(notes).toBeDisabled();
			await pressEscape(screen.getByTestId('issue-detail-sheet'));
			screen.getByTestId<HTMLDialogElement>('issue-detail-sheet').close();
			await vi.advanceTimersByTimeAsync(0);
			expect(screen.getByTestId<HTMLDialogElement>('issue-detail-sheet').open).toBe(true);
			expect(onclose).not.toHaveBeenCalled();

			// Saved input is no unsaved change.
			await vi.advanceTimersByTimeAsync(1);
			expect(onclose).toHaveBeenCalledOnce();
			expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
		});

		it('stays open when the user goes back in the meantime', async () => {
			setTestURL('/collection');
			const saving = Promise.withResolvers<void>();
			onsave = vi.fn(() => saving.promise);
			open();
			await waitFor(() => expect(testPage.state.layer).toBeTruthy());
			await userEvent.click(button());
			await pressBack();
			await waitFor(() => expect(testPage.state.layer).toBeTruthy());
			expect(onclose).not.toHaveBeenCalled();
			saving.resolve();
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
		});

		it.each([
			[
				new UserError('Das Heft konnte nicht geladen werden.'),
				'Das Heft konnte nicht geladen werden.'
			],
			['untyped failure', 'Der Eintrag konnte nicht gespeichert werden.']
		])('keeps the input after a failure', async (cause, message) => {
			onsave = vi.fn().mockRejectedValueOnce(cause).mockResolvedValueOnce(undefined);
			open(sampleEntry);
			const notes = screen.getByTestId('notes-textarea');
			await userEvent.type(notes, ' and more');
			await userEvent.click(button());
			expect(await screen.findByTestId('sheet-error')).toHaveTextContent(message);
			expect(notes).toHaveValue(`${sampleEntry.notes ?? ''} and more`);
			expect(button()).toBeEnabled();
			await waitFor(() => expect(button()).toHaveFocus());
			expect(onclose).not.toHaveBeenCalled();

			await userEvent.click(button());
			expect(screen.queryByTestId('sheet-error')).not.toBeInTheDocument();
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
		});

		it('adds a second copy on request', async () => {
			const view = open(sampleEntry);
			await userEvent.click(button());
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
			await view.rerender({ collection_entry: null });
			await userEvent.click(button());
			expect(onsave).toHaveBeenCalledTimes(2);
		});

		it('leaves a sheet alone that was opened later', async () => {
			const saving = Promise.withResolvers<void>();
			onsave = vi.fn(() => saving.promise);
			const view = open();
			await userEvent.click(button());
			await view.rerender({ issue: null });
			saving.resolve();
			await view.rerender({ issue: { ...sampleIssue, id: 43 } });
			await waitFor(() => expect(button()).toBeEnabled());
			expect(onclose).not.toHaveBeenCalled();
		});
	});

	describe('removal', () => {
		const photos = [{ id: 1 }, { id: 2 }];
		const question = () => screen.getByRole('alertdialog');

		async function open(entry: Partial<CollectionEntry> = {}) {
			const collection_entry = {
				...sampleEntry,
				series_name: 'Maddrax',
				copy_number: 2,
				notes: 'Saved note',
				...entry
			};
			render(IssueDetailSheet, {
				props: { issue: sampleIssue, collection_entry, onclose, onsave, ondelete }
			});
			await fireEvent.input(screen.getByTestId('notes-textarea'), { target: { value: '' } });
		}

		const photosAreKnown = () =>
			waitFor(() => expect(screen.getByTestId('photo-count')).toHaveTextContent('2/'));

		it('asks and names what is lost', async () => {
			mockFetchCollectionPhotos.mockResolvedValue(photos);
			await open();
			await photosAreKnown();
			await userEvent.click(screen.getByTestId('delete-button'));
			expect(question()).toHaveAccessibleName('Eintrag entfernen?');
			expect(question()).toHaveAccessibleDescription(
				'Maddrax #42, Exemplar 2, wird aus deiner Sammlung entfernt. ' +
					'Damit gehen die Notiz und 2 Fotos verloren.'
			);
			await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
			expect(ondelete).not.toHaveBeenCalled();

			await userEvent.click(screen.getByTestId('delete-button'));
			await userEvent.dblClick(screen.getByRole('button', { name: 'Eintrag entfernen' }));
			expect(ondelete).toHaveBeenCalledOnce();
			expect(onclose).not.toHaveBeenCalled();
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
		});

		it('also asks while the photos are loading', async () => {
			mockFetchCollectionPhotos.mockReturnValue(new Promise(() => {}));
			await open();
			await userEvent.click(screen.getByTestId('delete-button'));
			expect(question()).toHaveAccessibleDescription(/eigene Fotos, falls vorhanden, verloren/);
		});

		it('knows that a wanted issue has no photos', async () => {
			await open({ status: 'wanted', copy_number: null, notes: null });
			await userEvent.click(screen.getByTestId('delete-button'));
			expect(question()).toHaveAccessibleDescription(
				'Maddrax #42 wird aus deiner Sammlung entfernt. ' +
					'Der Eintrag hat keine Notiz und keine Fotos.'
			);
		});

		it('explains a failure in the question', async () => {
			ondelete = vi.fn().mockRejectedValue(new Error('Delete failed'));
			await open();
			await userEvent.click(screen.getByTestId('delete-button'));
			await userEvent.click(screen.getByRole('button', { name: 'Eintrag entfernen' }));
			expect(await screen.findByTestId('confirm-error')).toHaveTextContent(
				'Das hat nicht geklappt. Bitte versuche es erneut.'
			);
			await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
			expect(screen.getByTestId('save-button')).toBeEnabled();
			expect(onclose).not.toHaveBeenCalled();
		});

		it('asks before a wanted issue loses its photos', async () => {
			mockFetchCollectionPhotos.mockResolvedValue(photos);
			await open();
			await photosAreKnown();
			await userEvent.click(screen.getByTestId('status-wanted'));
			await userEvent.click(screen.getByTestId('save-button'));
			expect(question()).toHaveAccessibleName('Fotos löschen?');
			expect(question()).toHaveAccessibleDescription(/2 Fotos werden gelöscht\./);
			await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
			expect(onsave).not.toHaveBeenCalled();

			await userEvent.click(screen.getByTestId('save-button'));
			await userEvent.click(screen.getByRole('button', { name: 'Speichern und Fotos löschen' }));
			expect(onsave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'wanted' }));
			await waitFor(() => expect(onclose).toHaveBeenCalledOnce());
		});

		it('does not ask for photos that do not exist', async () => {
			await open();
			await waitFor(() => expect(screen.getByTestId('photo-dropzone')).toBeInTheDocument());
			await userEvent.click(screen.getByTestId('status-wanted'));
			await userEvent.click(screen.getByTestId('save-button'));
			expect(onsave).toHaveBeenCalledOnce();
			expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
		});
	});

	it('calls onsave with correct data when save button is clicked', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith({
			issue_id: 42,
			condition_grade: 'Z2',
			status: 'owned',
			notes: ''
		});
	});

	it('pre-fills fields from existing collection entry', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
		});

		const notesTextarea = screen.getByTestId('notes-textarea') as HTMLTextAreaElement;
		expect(notesTextarea.value).toBe('My note');
	});

	it('selects copies of all editions and starts another copy', async () => {
		const firstEntry = sinclairEntry(1, firstSkulls);
		const secondEntry = sinclairEntry(2, secondSkulls);
		const onselectentry = vi.fn();
		const onaddcopy = vi.fn();
		render(IssueDetailSheet, {
			props: {
				issue: firstSkulls,
				collection_entry: firstEntry,
				collection_entries: [firstEntry, secondEntry],
				onselectentry,
				onaddcopy,
				onclose,
				onsave
			}
		});
		const user = userEvent.setup();

		expect(
			screen.getAllByTestId('edition-entry-option').map((option) => option.textContent?.trim())
		).toEqual([
			expect.stringMatching(/^1\. Auflage\s+Exemplar 1$/),
			expect.stringMatching(/^2\. Auflage\s+Band 12 · Exemplar 1$/)
		]);
		await user.click(screen.getByRole('button', { name: /2\. Auflage/ }));
		expect(onselectentry).toHaveBeenCalledWith(secondEntry);
		await user.click(screen.getByRole('button', { name: /Weiteres Exemplar/ }));
		expect(onaddcopy).toHaveBeenCalledOnce();
	});

	it('names no edition without a choice and tolerates an absent selection callback', async () => {
		const entryWithoutEdition = { ...onlyEditionEntry, copy_number: null };
		render(IssueDetailSheet, {
			props: {
				issue: onlyEditionIssue,
				collection_entry: entryWithoutEdition,
				collection_entries: [entryWithoutEdition],
				onclose,
				onsave
			}
		});

		const option = screen.getByTestId('edition-entry-option');
		expect(option).toHaveTextContent(/^Exemplar –$/);
		expect(screen.getByTestId('issue-detail-sheet')).not.toHaveTextContent('Auflage');
		expect(screen.queryByTestId('edition-select')).not.toBeInTheDocument();
		await userEvent.setup().click(option);
		expect(screen.queryByTestId('add-copy-button')).not.toBeInTheDocument();
	});

	describe('choice of the edition', () => {
		const choices = () =>
			screen.getAllByRole('option').map((option) => (option as HTMLOptionElement).text);

		it('offers all editions of the novel and starts a copy with the opened issue', async () => {
			render(IssueDetailSheet, {
				props: { issue: secondSkulls, collection_entry: null, onclose, onsave }
			});
			const user = userEvent.setup();

			expect(screen.getByTestId('sheet-issue-number')).toHaveTextContent('#12 · 2. Auflage');
			expect(choices()).toEqual([
				'Auflage unbekannt',
				'1. Auflage, Band 58',
				'2. Auflage, Band 12, grüner Rand',
				'3. Auflage, Band 7'
			]);
			expect(screen.getByLabelText('Auflage')).toHaveDisplayValue(
				'2. Auflage, Band 12, grüner Rand'
			);
			await user.selectOptions(screen.getByLabelText('Auflage'), '3. Auflage, Band 7');
			await user.click(screen.getByTestId('save-button'));

			expect(onsave).toHaveBeenCalledWith(
				expect.objectContaining({ issue_id: thirdSkulls.id, edition_specified: true })
			);
		});

		it('starts a wish with any edition until the user chooses one', async () => {
			render(IssueDetailSheet, {
				props: { issue: firstSkulls, collection_entry: null, onclose, onsave }
			});
			const user = userEvent.setup();

			await user.click(screen.getByTestId('status-wanted'));
			expect(screen.getByTestId('edition-select')).toHaveDisplayValue('Jede Auflage');
			expect(choices()).not.toContain('Auflage unbekannt');
			await user.click(screen.getByTestId('status-owned'));
			expect(screen.getByTestId('edition-select')).toHaveDisplayValue('1. Auflage, Band 58');

			await user.click(screen.getByTestId('status-wanted'));
			await user.click(screen.getByTestId('save-button'));
			expect(onsave).toHaveBeenLastCalledWith(
				expect.objectContaining({ issue_id: firstSkulls.id, edition_specified: false })
			);
			await waitFor(() => expect(screen.getByTestId('save-button')).toBeEnabled());

			await user.selectOptions(screen.getByTestId('edition-select'), '1. Auflage, Band 58');
			await user.click(screen.getByTestId('save-button'));
			expect(onsave).toHaveBeenLastCalledWith(
				expect.objectContaining({ issue_id: firstSkulls.id, edition_specified: true })
			);
		});

		it('changes the edition of an existing copy only when the user does', async () => {
			render(IssueDetailSheet, {
				props: {
					issue: firstSkulls,
					collection_entry: sinclairEntry(1, firstSkulls, { edition_specified: false }),
					onclose,
					onsave
				}
			});
			const user = userEvent.setup();

			expect(screen.getByTestId('edition-select')).toHaveDisplayValue('Auflage unbekannt');
			await user.click(screen.getByTestId('save-button'));
			expect(onsave).toHaveBeenLastCalledWith({
				condition_grade: 'Z2',
				status: 'owned',
				notes: ''
			});
			await waitFor(() => expect(screen.getByTestId('save-button')).toBeEnabled());

			await user.selectOptions(
				screen.getByTestId('edition-select'),
				'2. Auflage, Band 12, grüner Rand'
			);
			await user.click(screen.getByTestId('save-button'));
			expect(onsave).toHaveBeenLastCalledWith({
				condition_grade: 'Z2',
				status: 'owned',
				notes: '',
				issue_id: secondSkulls.id,
				edition_specified: true
			});
		});
	});

	it('normalizes a virtual entry with absent editable values to defaults', () => {
		render(IssueDetailSheet, {
			props: {
				issue: sampleIssue,
				collection_entry: {
					...sampleEntry,
					condition_grade: null,
					status: 'missing',
					notes: null
				},
				onclose,
				onsave
			}
		});

		expect(screen.getByTestId('condition-chip-Z2')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-owned')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('notes-textarea')).toHaveValue('');
	});

	it('renders status radio buttons', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		expect(screen.getByTestId('status-owned')).toBeInTheDocument();
		expect(screen.getByTestId('status-duplicate')).toBeInTheDocument();
		expect(screen.getByTestId('status-wanted')).toBeInTheDocument();
	});

	it('status buttons toggle correctly', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const user = userEvent.setup();

		// Default: owned is active
		expect(screen.getByTestId('status-owned')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-wanted')).toHaveAttribute('aria-checked', 'false');

		// Click wanted
		await user.click(screen.getByTestId('status-wanted'));

		expect(screen.getByTestId('status-wanted')).toHaveAttribute('aria-checked', 'true');
		expect(screen.getByTestId('status-owned')).toHaveAttribute('aria-checked', 'false');
	});

	it('sends updated status when saving after toggle', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-wanted'));
		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith(
			expect.objectContaining({
				status: 'wanted',
				condition_grade: undefined
			})
		);
		expect(screen.getByTestId('wanted-condition-hint')).toBeInTheDocument();
	});

	it('requires a condition when a conditionless wanted entry becomes owned', async () => {
		render(IssueDetailSheet, {
			props: {
				issue: sampleIssue,
				collection_entry: {
					...sampleEntry,
					status: 'wanted',
					condition_grade: null
				},
				onclose,
				onsave
			}
		});
		const user = userEvent.setup();

		expect(screen.getByTestId('wanted-condition-hint')).toBeInTheDocument();
		// The arrow keys choose the status like in any other radio group.
		screen.getByTestId('status-wanted').focus();
		await user.keyboard('{Home}');
		expect(screen.getByTestId('status-owned')).toHaveFocus();
		expect(screen.getByTestId('status-wanted')).toHaveAttribute('tabindex', '-1');
		expect(screen.getByTestId('condition-chip-Z2')).toBeInTheDocument();
		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith(
			expect.objectContaining({ status: 'owned', condition_grade: 'Z2' })
		);
	});

	it('only shows photo management for a physical collection status', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
		});
		const user = userEvent.setup();

		expect(screen.getByTestId('photo-uploader')).toBeInTheDocument();
		await user.click(screen.getByTestId('status-wanted'));
		expect(screen.queryByTestId('photo-uploader')).not.toBeInTheDocument();
		expect(
			screen.getByText('Eigene Fotos sind für vorhandene oder doppelte Exemplare verfügbar.')
		).toBeInTheDocument();
	});

	it('keeps photo management hidden until a wanted status change is saved', async () => {
		render(IssueDetailSheet, {
			props: {
				issue: sampleIssue,
				collection_entry: { ...sampleEntry, status: 'wanted', condition_grade: null },
				onclose,
				onsave
			}
		});
		const user = userEvent.setup();

		await user.click(screen.getByTestId('status-owned'));
		expect(screen.queryByTestId('photo-uploader')).not.toBeInTheDocument();
		expect(
			screen.getByText('Eigene Fotos sind für vorhandene oder doppelte Exemplare verfügbar.')
		).toBeInTheDocument();
	});

	it('shows cover image when available', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		const img = screen.getByAltText('Cover von #42: Dunkle Zukunft');
		expect(img).toBeInTheDocument();
		expect(img.getAttribute('src')).toContain('cover.jpg');
	});

	it('shows the placeholder instead of a remote cover', () => {
		render(IssueDetailSheet, {
			props: {
				issue: { ...sampleIssue, cover_local_path: null },
				collection_entry: null,
				onclose,
				onsave
			}
		});

		expect(screen.queryByAltText('Cover von #42: Dunkle Zukunft')).not.toBeInTheDocument();
		expect(screen.getAllByText('#42').length).toBeGreaterThanOrEqual(1);
	});

	it('shows author and cycle info', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		expect(screen.getByText('Jo Zybell')).toBeInTheDocument();
		expect(screen.getByText(/Kreuzfahrt/)).toBeInTheDocument();
	});

	it('shows wiki link when available', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		const link = screen.getByTestId('wiki-link');
		expect(link).toHaveAttribute('href', 'https://wiki.example.com/42');
		expect(link).toHaveAttribute('target', '_blank');
	});

	it('hides wiki link when not available', () => {
		render(IssueDetailSheet, {
			props: {
				issue: { ...sampleIssue, source_wiki_url: null },
				collection_entry: null,
				onclose,
				onsave
			}
		});

		expect(screen.queryByTestId('wiki-link')).not.toBeInTheDocument();
	});

	it('renders notes textarea with placeholder', () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});

		const textarea = screen.getByTestId('notes-textarea');
		expect(textarea).toHaveAttribute('placeholder', 'Optional, z. B. Variantcover oder Aufkleber');
	});

	it('includes notes when saving with text', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const user = userEvent.setup();

		const textarea = screen.getByTestId('notes-textarea');
		await user.type(textarea, 'Test notes');
		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith(
			expect.objectContaining({
				notes: 'Test notes'
			})
		);
	});

	it('sends an empty string to remove an existing note', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
		});
		const user = userEvent.setup();

		const textarea = screen.getByTestId('notes-textarea');
		await user.clear(textarea);
		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith(expect.objectContaining({ notes: '' }));
	});

	it('preserves unicode and line breaks in notes', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const user = userEvent.setup();

		await user.type(screen.getByTestId('notes-textarea'), 'Erste Zeile\nGrüße 📚');
		await user.click(screen.getByTestId('save-button'));

		expect(onsave).toHaveBeenCalledWith(
			expect.objectContaining({ notes: 'Erste Zeile\nGrüße 📚' })
		);
	});

	it('limits notes to 10,000 Unicode characters and displays a counter', async () => {
		render(IssueDetailSheet, {
			props: { issue: sampleIssue, collection_entry: null, onclose, onsave }
		});
		const textarea = screen.getByTestId('notes-textarea') as HTMLTextAreaElement;

		expect(screen.getByText(/0\/10000/)).toBeInTheDocument();
		await fireEvent.input(textarea, { target: { value: '📚'.repeat(10_001) } });
		expect(Array.from(textarea.value)).toHaveLength(10_000);
		expect(screen.getByText(/10000\/10000/)).toBeInTheDocument();
	});

	it('hides authors section when empty', () => {
		render(IssueDetailSheet, {
			props: {
				issue: { ...sampleIssue, authors: [] },
				collection_entry: null,
				onclose,
				onsave
			}
		});

		expect(screen.queryByText('Jo Zybell')).not.toBeInTheDocument();
	});

	it('hides cycle section when null', () => {
		render(IssueDetailSheet, {
			props: {
				issue: { ...sampleIssue, cycle: null },
				collection_entry: null,
				onclose,
				onsave
			}
		});

		expect(screen.queryByText(/Zyklus/)).not.toBeInTheDocument();
	});

	describe('page behind', () => {
		const root = document.documentElement;
		const open = () =>
			render(IssueDetailSheet, {
				props: { issue: sampleIssue, collection_entry: sampleEntry, onclose, onsave }
			});

		it.each([
			['keeps the width of its scrollbar', window.innerWidth - 15, true],
			['gets no gap if it does not scroll', window.innerWidth, false]
		])('%s', async (_, clientWidth, reserved) => {
			vi.spyOn(root, 'clientWidth', 'get').mockReturnValue(clientWidth);
			const { unmount } = open();
			await screen.findByTestId('issue-detail-sheet');
			expect(root.classList.contains('keeps-scrollbar-gutter')).toBe(reserved);
			unmount();
			expect(root).not.toHaveClass('keeps-scrollbar-gutter');
		});
	});

	describe('link to the issue page', () => {
		const link = () => screen.getByTestId('issue-page-link');
		const open = (overrides = {}) =>
			render(IssueDetailSheet, {
				props: {
					issue: sampleIssue,
					collection_entry: sampleEntry,
					onclose,
					onsave,
					...overrides
				}
			});

		it('leaves no history entry of the sheet behind', async () => {
			setTestURL('/collection');
			open();
			await waitFor(() => expect(testPage.state.layer).toBeDefined());
			expect(link()).toHaveTextContent('Bewertungen und Kommentare');
			expect(link()).toHaveAttribute('href', '/issues/42');

			await userEvent.click(link());
			await waitFor(() => expect(renderedAddress()).toMatch(/\/issues\/42$/));
			expect(onclose).not.toHaveBeenCalled();
			await pressBack();
			expect(renderedAddress()).toMatch(/\/collection$/);
			expect(testPage.state.layer).toBeUndefined();
		});

		it('asks before it loses changes', async () => {
			setTestURL('/collection');
			open();
			await waitFor(() => expect(testPage.state.layer).toBeDefined());
			await userEvent.type(screen.getByTestId('notes-textarea'), ' unsaved');

			await userEvent.click(link());
			expect(screen.getByRole('alertdialog', { name: 'Änderungen verwerfen?' })).toBeVisible();
			await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
			expect(testPage.url.pathname).toBe('/collection');

			await userEvent.click(link());
			await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
			await waitFor(() => expect(testPage.url.pathname).toBe('/issues/42'));
		});

		it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }])(
			'leaves %o to the browser',
			async (modifier) => {
				setTestURL('/collection');
				open();
				await waitFor(() => expect(testPage.state.layer).toBeDefined());
				let prevented: boolean | undefined;
				// jsdom cannot open tabs.
				window.addEventListener(
					'click',
					(event) => {
						prevented = event.defaultPrevented;
						event.preventDefault();
					},
					{ once: true }
				);
				await fireEvent.click(link(), modifier);
				expect(prevented).toBe(false);
				expect(testPage.url.pathname).toBe('/collection');
			}
		);

		it('waits for a running save', async () => {
			setTestURL('/collection');
			open({ onsave: () => new Promise(() => {}) });
			await waitFor(() => expect(testPage.state.layer).toBeDefined());
			await userEvent.click(screen.getByTestId('save-button'));
			await userEvent.click(link());
			expect(testPage.url.pathname).toBe('/collection');
		});
	});
});
