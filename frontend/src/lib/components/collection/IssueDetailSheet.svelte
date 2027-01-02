<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type {
		CollectionEntry,
		CollectionEntryForm,
		PersistedCollectionStatus
	} from '#lib/api/collection.js';
	import type { ConditionGrade } from '#lib/collection/conditions.js';
	import {
		MAX_COLLECTION_NOTE_LENGTH,
		countCollectionNoteCharacters,
		limitCollectionNote
	} from '#lib/collection/notes.js';
	import type { NovelReadingStatus } from '#lib/api/reading.js';
	import type { Issue } from '#lib/api/series.js';
	import {
		changedEntryEdition,
		editionLabel,
		editionOptions,
		initialEditionChoice,
		issueNumberLabel,
		newEntryEdition,
		type EditionChoice
	} from '#lib/collection/editions.js';
	import { entryName, losesPhotos, photoLoss, removalLoss } from '#lib/collection/removal.js';
	import ConditionChips from './ConditionChips.svelte';
	import EditionSelect from './EditionSelect.svelte';
	import IssueCover from './IssueCover.svelte';
	import ReadingStatus from './ReadingStatus.svelte';
	import PhotoUploader from '#lib/components/media/PhotoUploader.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { trackUnsavedChanges } from '#lib/offline/pwa.svelte.js';
	import { absorbDoubleClick } from '#lib/utils/double-click.js';
	import { createHistoryLayer } from '#lib/utils/history-layer.svelte.js';
	import { radioGroupKeys } from '#lib/utils/radio-group.js';

	interface Props {
		issue: Issue | null;
		series_name?: string | null;
		/** Null while the reading status is unknown. */
		read_novel_ids?: ReadonlySet<number> | null;
		onreadingsaved?: (saved: NovelReadingStatus) => void;
		collection_entry: CollectionEntry | null;
		collection_entries?: CollectionEntry[];
		onclose: () => void;
		/**
		 * A new entry names its issue, an existing one only a changed edition. Rejects if nothing was
		 * stored, otherwise `onclose` follows.
		 */
		onsave: (data: CollectionEntryForm) => Promise<void>;
		/** Rejects if nothing was removed, otherwise `onclose` follows. */
		ondelete?: () => Promise<void>;
		onselectentry?: (entry: CollectionEntry) => void;
		onaddcopy?: () => void;
	}

	let {
		issue,
		series_name = null,
		read_novel_ids = null,
		onreadingsaved,
		collection_entry,
		collection_entries = [],
		onclose,
		onsave,
		ondelete,
		onselectentry,
		onaddcopy
	}: Props = $props();

	let conditionGrade = $state<ConditionGrade>('Z2');
	let status = $state<PersistedCollectionStatus>('owned');
	let notes = $state('');
	/** Null until the user chooses, because the default for a new entry follows its status. */
	let chosenEdition = $state<EditionChoice | null>(null);
	const ENTRY_STATUSES = ['owned', 'duplicate', 'wanted'] as const;
	/** Lets the second click of a double click end here and not on the page behind. */
	const MIN_PENDING_MS = 300;
	let pressedBeside = false;
	let pending = $state<'save' | 'delete' | null>(null);
	let saveError = $state<string | null>(null);
	let saveButton = $state<HTMLButtonElement>();
	/** The last known number stays while the photos are hidden, null means unknown. */
	let photoCount = $state<number | null>(null);
	/** `then` follows a confirmed question once it is gone, so that it can move the focus. */
	let question = $state.raw<{ kind: 'discard' | 'remove' | 'photos'; then: () => void } | null>(
		null
	);
	let confirmed = false;
	const layer = createHistoryLayer(handleBack);

	// Sync state when props change
	$effect(() => {
		if (!issue) return;
		conditionGrade = collection_entry?.condition_grade ?? 'Z2';
		status =
			collection_entry && collection_entry.status !== 'missing' ? collection_entry.status : 'owned';
		notes = collection_entry?.notes ?? '';
		chosenEdition = null;
		saveError = null;
	});

	const isOpen = $derived(issue !== null);
	/** Missing issues have the ID 0, copies that wait for their first transfer a negative one. */
	const isEditing = $derived(collection_entry !== null && collection_entry.id !== 0);
	const isOnServer = $derived(collection_entry !== null && collection_entry.id > 0);
	const needsCondition = $derived(status !== 'wanted' || collection_entry?.condition_grade != null);
	const noteLength = $derived(countCollectionNoteCharacters(notes));
	const savedEntry = $derived(isEditing ? collection_entry : null);
	const editions = $derived(issue ? editionOptions(issue, savedEntry) : []);
	const initialEdition = $derived(issue ? initialEditionChoice(issue, savedEntry, status) : 'any');
	const edition = $derived(chosenEdition ?? initialEdition);
	const unsavedChanges = $derived(
		status !==
			(collection_entry && collection_entry.status !== 'missing'
				? collection_entry.status
				: 'owned') ||
			(needsCondition && conditionGrade !== (collection_entry?.condition_grade ?? 'Z2')) ||
			notes !== (collection_entry?.notes ?? '') ||
			edition !== initialEdition
	);

	$effect(() => {
		if (!isOpen) return;
		void layer.enter();
		return () => {
			question = null;
			void layer.leave();
		};
	});

	function ask(kind: 'discard' | 'remove' | 'photos', then: () => void) {
		confirmed = false;
		question = { kind, then };
	}

	function handleAnswer() {
		const answered = question;
		question = null;
		if (confirmed) answered?.then();
	}

	/** Runs the action at once, or after the user agreed to lose the changes. */
	function guard(action: () => void | Promise<void>) {
		if (unsavedChanges) ask('discard', action);
		else action();
	}

	/** Locks the sheet until the change is stored. */
	async function run(kind: 'save' | 'delete', action: () => Promise<void> | undefined) {
		pending = kind;
		try {
			await Promise.all([action(), new Promise((resolve) => setTimeout(resolve, MIN_PENDING_MS))]);
			confirmed = true;
		} finally {
			pending = null;
		}
	}

	async function handleSave() {
		if (pending || !issue) return;
		if (savedEntry && losesPhotos(savedEntry, status, photoCount)) return ask('photos', onclose);
		const saved = issue;
		saveError = null;
		try {
			await run('save', store);
			// The page may have closed the sheet in the meantime.
			if (issue === saved) onclose();
		} catch (cause) {
			saveError = errorMessage(cause, 'Der Eintrag konnte nicht gespeichert werden.');
			await tick();
			saveButton?.focus();
		}
	}

	async function store() {
		if (!issue) return;
		await onsave({
			condition_grade: needsCondition ? conditionGrade : undefined,
			status,
			notes,
			...(savedEntry
				? changedEntryEdition(issue, savedEntry, edition)
				: newEntryEdition(issue, edition))
		});
	}

	/** Every way to close the sheet ends here. */
	function requestClose() {
		if (!pending) guard(onclose);
	}

	function openIssuePage(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
		if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
			return;
		event.preventDefault();
		if (pending || !issue) return;
		const { id } = issue;
		guard(async () => {
			// Then one step back leads to the page behind. Replacing the entry of the sheet instead makes
			// SvelteKit keep the issue on the screen, because it takes both entries for the same page.
			await layer.leave();
			await goto(resolve(`issues/${id}`));
		});
	}

	function handleBack() {
		// The entry is already gone, but the sheet stays open.
		if (pending || unsavedChanges) void layer.enter();
		requestClose();
	}

	function handleClosed(event: Event & { currentTarget: HTMLDialogElement }) {
		// Browsers ignore the page when Escape is pressed again and again.
		if (pending || unsavedChanges) event.currentTarget.showModal();
		requestClose();
	}

	function handleCancel(event: Event) {
		// Cancelling the photo selection sends an event of the same name from inside the sheet.
		if (event.target !== event.currentTarget) return;
		// The browser closes the sheet anyway. A question asked now would lie below the reopened sheet.
		if (!event.cancelable) return;
		// The sheet disappears when its page takes the issue away.
		event.preventDefault();
		requestClose();
	}

	function open(dialog: HTMLDialogElement) {
		// The page behind no longer scrolls, but must not grow into the place of its scrollbar.
		const root = document.documentElement;
		root.classList.toggle('keeps-scrollbar-gutter', window.innerWidth > root.clientWidth);
		dialog.showModal();
		return () => root.classList.remove('keeps-scrollbar-gutter');
	}

	/** The backdrop belongs to the dialog, everything inside it to other elements. */
	function isBeside(event: MouseEvent): boolean {
		return event.target === event.currentTarget;
	}

	function handleClick(event: MouseEvent) {
		// A text selection that ends beside the sheet also reports a click there.
		if (pressedBeside && isBeside(event)) requestClose();
	}

	function handleNotesInput(event: Event) {
		const textarea = event.currentTarget as HTMLTextAreaElement;
		notes = limitCollectionNote(textarea.value);
		if (textarea.value !== notes) textarea.value = notes;
	}
</script>

{#if isOpen && issue}
	<dialog
		{@attach open}
		{@attach absorbDoubleClick}
		use:trackUnsavedChanges={() => unsavedChanges}
		class="sheet fixed inset-x-0 top-auto bottom-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-(--glass-border) text-(--text-primary) backdrop:bg-black/50 md:inset-0 md:m-auto md:max-h-[90dvh] md:w-[min(94vw,62rem)] md:rounded-2xl"
		style="background: var(--surface-raised);"
		aria-labelledby="sheet-title"
		oncancel={handleCancel}
		onclose={handleClosed}
		onpointerdown={(event) => (pressedBeside = isBeside(event))}
		onclick={handleClick}
		data-testid="issue-detail-sheet"
	>
		<!-- Fills the dialog, so that only a click beside it reaches the dialog itself. -->
		<div class="min-h-full">
			<!-- Comes first and stays in view, also after scrolling a long sheet. -->
			<div class="sticky top-0 z-10 flex h-0 justify-end">
				<button
					type="button"
					class="mt-2 mr-2 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-(--glass-border) text-lg"
					style="background: var(--surface-raised); color: var(--text-primary);"
					aria-label="Heftdetails schließen"
					onclick={requestClose}
					disabled={pending !== null}
					data-testid="sheet-close-button"
				>
					<span aria-hidden="true">✕</span>
				</button>
			</div>

			<!-- Drag handle (mobile) -->
			<div class="flex justify-center py-2 md:hidden">
				<div class="w-10 h-1 rounded-full" style="background: var(--glass-border);"></div>
			</div>

			<div class="sheet-layout p-5">
				<div>
					<!-- Header -->
					<div class="flex gap-4 mb-6 md:flex-col md:items-start">
						<IssueCover
							src={issue.cover_local_path}
							cover_edition={issue.cover_edition}
							issue_number={issue.issue_number}
							issue_number_end={issue.issue_number_end}
							title={issue.title}
							{series_name}
							class="w-24 h-36 md:w-48 md:h-72 shadow-md rounded flex-shrink-0"
							priority
						/>
						<div class="min-w-0 pr-8 md:pr-0">
							<p
								class="text-xs"
								style="color: var(--text-tertiary);"
								data-testid="sheet-issue-number"
							>
								{[`#${issueNumberLabel(issue)}`, editionLabel(issue, 'owned')]
									.filter(Boolean)
									.join(' · ')}
							</p>
							<h2 id="sheet-title" class="text-lg font-bold" style="color: var(--text-primary);">
								{issue.title}
							</h2>
							{#if issue.authors?.length}
								<p class="text-sm mt-1" style="color: var(--text-secondary);">
									{issue.authors.join(', ')}
								</p>
							{/if}
							{#if issue.cycle}
								<p class="text-xs mt-1" style="color: var(--text-tertiary);">
									Zyklus: {issue.cycle}
								</p>
							{/if}
							<a
								href={resolve(`issues/${issue.id}`)}
								onclick={openIssuePage}
								class="link mt-2 inline-block py-1 text-sm"
								data-testid="issue-page-link"
							>
								Bewertungen und Kommentare
							</a>
						</div>
					</div>

					{#if onreadingsaved}
						<section class="mb-6" aria-labelledby="sheet-reading-heading">
							<h3
								id="sheet-reading-heading"
								class="mb-2 text-sm font-semibold"
								style="color: var(--text-primary);"
							>
								Lesestatus
							</h3>
							<ReadingStatus novels={issue.novels} {read_novel_ids} onsaved={onreadingsaved} />
						</section>
					{/if}
				</div>
				<div class="copy-panel panel">
					<!-- Collection actions -->
					<fieldset class="min-w-0" disabled={pending !== null}>
						<section class="mb-6">
							{#if collection_entries.length > 0}
								<div class="mb-5" data-testid="edition-entry-list">
									<h3 class="mb-2 text-sm font-semibold" style="color: var(--text-primary);">
										Deine Exemplare
									</h3>
									<div class="flex flex-wrap gap-2">
										{#each collection_entries as entry (entry.id)}
											<button
												type="button"
												aria-pressed={collection_entry?.id === entry.id}
												onclick={() => {
													if (collection_entry?.id !== entry.id)
														guard(() => onselectentry?.(entry));
												}}
												class="cursor-pointer rounded-lg px-3 py-2 text-left text-xs"
												style={collection_entry?.id === entry.id
													? 'background: var(--color-brand-500); color: #000;'
													: 'background: var(--glass); color: var(--text-secondary);'}
												data-testid="edition-entry-option"
											>
												{#if editionLabel(entry, entry.status)}
													<span class="block font-semibold">
														{editionLabel(entry, entry.status)}
													</span>
												{/if}
												<span class="block">
													{entry.issue_id === issue.id
														? ''
														: `Band ${issueNumberLabel(entry)} · `}Exemplar {entry.copy_number ??
														'–'}
												</span>
											</button>
										{/each}
										{#if onaddcopy}
											<button
												type="button"
												onclick={() => {
													if (collection_entry) guard(onaddcopy);
												}}
												class="cursor-pointer rounded-lg px-3 py-2 text-xs"
												style="border: 1px dashed var(--glass-border); color: var(--text-secondary);"
												data-testid="add-copy-button"
											>
												+ Weiteres Exemplar
											</button>
										{/if}
									</div>
								</div>
							{/if}

							<h3 class="text-sm font-semibold mb-3" style="color: var(--text-primary);">
								Sammlungsstatus
							</h3>

							<!-- Status toggle -->
							<div
								class="flex gap-2 mb-4"
								role="radiogroup"
								aria-label="Status"
								{@attach radioGroupKeys}
							>
								{#each ENTRY_STATUSES as s (s)}
									{@const isActive = status === s}
									{@const label =
										s === 'owned' ? 'Vorhanden' : s === 'duplicate' ? 'Doppelt' : 'Gesucht'}
									{@const color = `var(--color-status-${s})`}
									<button
										type="button"
										class="flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer"
										style={isActive
											? `background-color: ${color}; color: #000;`
											: `background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-secondary);`}
										role="radio"
										aria-checked={isActive}
										tabindex={isActive ? 0 : -1}
										onclick={() => (status = s)}
										data-testid={`status-${s}`}
									>
										{label}
									</button>
								{/each}
							</div>

							<!-- Condition -->
							{#if needsCondition}
								<p class="text-xs mb-2" style="color: var(--text-tertiary);">Zustand</p>
								<ConditionChips value={conditionGrade} onchange={(g) => (conditionGrade = g)} />
							{:else}
								<p
									class="text-xs"
									style="color: var(--text-tertiary);"
									data-testid="wanted-condition-hint"
								>
									Ein Zustand wird erst benötigt, sobald du ein Exemplar besitzt oder anbietest.
								</p>
							{/if}

							{#if editions.length > 0}
								<EditionSelect
									id="entry-edition"
									options={editions}
									value={edition}
									{status}
									onchange={(choice) => (chosenEdition = choice)}
								/>
							{/if}

							<!-- Notes -->
							<label
								for="entry-notes"
								class="block text-xs mt-4 mb-1"
								style="color: var(--text-tertiary);"
							>
								Notizen
							</label>
							<textarea
								id="entry-notes"
								value={notes}
								oninput={handleNotesInput}
								rows="3"
								aria-describedby="entry-notes-hint"
								class="input w-full text-sm resize-none"
								placeholder="Optional, z. B. Variantcover oder Aufkleber"
								data-testid="notes-textarea"></textarea>
							<p
								id="entry-notes-hint"
								class="mt-1 text-[10px]"
								style="color: var(--text-tertiary);"
							>
								Leeren und speichern entfernt die Notiz. {noteLength}/{MAX_COLLECTION_NOTE_LENGTH}
							</p>

							{#if isOnServer && collection_entry && collection_entry.status !== 'wanted' && status !== 'wanted'}
								<PhotoUploader
									entryId={collection_entry.id}
									onphotoschange={(count) => (photoCount = count)}
								/>
							{:else if isOnServer && (collection_entry?.status === 'wanted' || status === 'wanted')}
								<p class="mt-4 text-xs" style="color: var(--text-tertiary);">
									Eigene Fotos sind für vorhandene oder doppelte Exemplare verfügbar.
								</p>
							{:else}
								<p class="mt-4 text-xs" style="color: var(--text-tertiary);">
									Speichere das Exemplar zuerst, um eigene Fotos hinzuzufügen.
								</p>
							{/if}
						</section>

						<!-- Error message -->
						{#if saveError}
							<div
								class="rounded-lg p-3 mb-3 text-sm"
								role="alert"
								style="border: 1px solid var(--color-error-foreground); color: var(--color-error-foreground);"
								data-testid="sheet-error"
							>
								{saveError}
							</div>
						{/if}

						<!-- Actions -->
						<div class="flex gap-3">
							<button
								bind:this={saveButton}
								type="button"
								class="flex-1 cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-wait disabled:opacity-60"
								style="background: var(--color-brand-500); color: #000;"
								onclick={handleSave}
								data-testid="save-button"
							>
								{pending === 'save' ? 'Wird gespeichert …' : isEditing ? 'Speichern' : 'Hinzufügen'}
							</button>
							{#if isOnServer && ondelete}
								<button
									type="button"
									class="rounded-lg px-4 py-2.5 text-sm cursor-pointer transition-colors"
									style="background: var(--glass); border: 1px solid var(--color-error-foreground); color: var(--color-error-foreground);"
									onclick={() => ask('remove', onclose)}
									data-testid="delete-button"
								>
									Entfernen
								</button>
							{/if}
						</div>
					</fieldset>

					<!-- Wiki link -->
					{#if issue.source_wiki_url}
						<!-- eslint-disable svelte/no-navigation-without-resolve -->
						<a
							href={issue.source_wiki_url}
							target="_blank"
							rel="noopener noreferrer"
							class="link block text-center text-xs mt-4"
							data-testid="wiki-link"
						>
							Im Wiki ansehen ↗
						</a>
					{/if}
				</div>
			</div>
		</div>
	</dialog>

	<!-- Every question gets its own dialog, because the last one may still be closing. -->
	{#key question}
		{#if question?.kind === 'discard'}
			<ConfirmDialog
				heading="Änderungen verwerfen?"
				confirm_label="Verwerfen"
				cancel_label="Weiter bearbeiten"
				onconfirm={() => {
					confirmed = true;
				}}
				onclose={handleAnswer}
			>
				<p>Deine Änderungen an diesem Heft sind noch nicht gespeichert.</p>
			</ConfirmDialog>
		{:else if question?.kind === 'remove' && savedEntry}
			<ConfirmDialog
				heading="Eintrag entfernen?"
				confirm_label="Eintrag entfernen"
				onconfirm={() => run('delete', () => ondelete?.())}
				onclose={handleAnswer}
			>
				<p>{entryName(savedEntry)} wird aus deiner Sammlung entfernt.</p>
				<p>{removalLoss(savedEntry.notes, savedEntry.status === 'wanted' ? 0 : photoCount)}</p>
			</ConfirmDialog>
		{:else if question?.kind === 'photos'}
			<ConfirmDialog
				heading="Fotos löschen?"
				confirm_label="Speichern und Fotos löschen"
				onconfirm={() => run('save', store)}
				onclose={handleAnswer}
			>
				<p>Gesuchte Hefte haben keine Fotos. {photoLoss(photoCount)}</p>
			</ConfirmDialog>
		{/if}
	{/key}
{/if}

<style>
	@media (width>=48rem) {
		.sheet-layout {
			display: grid;
			grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
			gap: 2rem;
			padding: 2rem 3.5rem 2rem 2rem;
		}
	}
	@media (width<26rem) {
		.copy-panel {
			padding: 0.75rem;
		}
		.sheet-layout {
			padding: 0.875rem;
		}
	}
</style>
