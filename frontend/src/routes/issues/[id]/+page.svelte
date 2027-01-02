<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { tick, untrack } from 'svelte';
	import { errorMessage, isNotFound } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import {
		fetchIssue,
		fetchSeries,
		type Issue,
		type IssueEdition,
		type Series
	} from '#lib/api/series.js';
	import { fetchReadingStatus } from '#lib/api/reading.js';
	import { applyReadingStatus } from '#lib/collection/reading.js';
	import {
		fetchCollectionEntriesByIssue,
		addToCollection,
		updateCollectionEntry,
		deleteCollectionEntry,
		type CollectionEntry,
		type PersistedCollectionStatus
	} from '#lib/api/collection.js';
	import { confirmedEntryId } from '#lib/offline/collection.js';
	import type { ConditionGrade } from '#lib/collection/conditions.js';
	import {
		MAX_COLLECTION_NOTE_LENGTH,
		countCollectionNoteCharacters,
		limitCollectionNote
	} from '#lib/collection/notes.js';
	import IssueIntro from '#lib/components/public/IssueIntro.svelte';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import NovelComments from '#lib/components/community/NovelComments.svelte';
	import NovelRating from '#lib/components/community/NovelRating.svelte';
	import ReadingStatus from '#lib/components/collection/ReadingStatus.svelte';
	import ConditionChips from '#lib/components/collection/ConditionChips.svelte';
	import PhotoUploader from '#lib/components/media/PhotoUploader.svelte';
	import EditionSelect from '#lib/components/collection/EditionSelect.svelte';
	import {
		changedEntryEdition,
		editionLabel,
		editionOptions,
		editionParameter,
		initialEditionChoice,
		issueNumberLabel,
		newEntryEdition,
		type EditionChoice
	} from '#lib/collection/editions.js';
	import { entryName, losesPhotos, photoLoss, removalLoss } from '#lib/collection/removal.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import ActionMessage, { type ActionResult } from '#lib/components/ui/ActionMessage.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { radioGroupKeys } from '#lib/utils/radio-group.js';
	import { isPossibleId } from '#lib/utils/route-id.js';

	const auth = getAuthState();

	let issue = $state<Issue | null>(null);
	let entry = $state<CollectionEntry | null>(null);
	let entries = $state<CollectionEntry[]>([]);
	let loading = $state(true);
	let notFound = $state(false);
	let loadError = $state<string | null>(null);
	/** The result of the last action on the shown copy. */
	let entryMessage = $state.raw<ActionResult | null>(null);
	let saving = $state(false);
	/** The last known number, null means unknown. */
	let photoCount = $state<number | null>(null);
	let question = $state.raw<{ kind: 'remove' | 'photos'; entry: CollectionEntry } | null>(null);
	let readNovelIds = $state.raw<ReadonlySet<number> | null>(null);
	/** Undefined while it is loading, null if it is unknown. */
	let series = $state.raw<Series | null | undefined>(undefined);

	// Editable fields
	let conditionGrade = $state<ConditionGrade>('Z2');
	let status = $state<PersistedCollectionStatus>('owned');
	let notes = $state('');
	/** Null until the user chooses, because the default for a new entry follows its status. */
	let chosenEdition = $state<EditionChoice | null>(null);
	const ENTRY_STATUSES = ['owned', 'duplicate', 'wanted'] as const;

	let collectionHeading = $state<HTMLElement>();
	/** Not reactive: only tells whether an answer still belongs to the open issue. */
	let latestLoad = 0;

	const issueId = $derived(Number(page.params.id));
	/** Leads to the edition that the issue belongs to. */
	const seriesPath = $derived.by((): 'series' | `series/${string}` => {
		if (!series) return 'series';
		const edition = issue?.edition && editionParameter(issue.edition);
		const query = edition ? `?${new URLSearchParams({ edition })}` : '';
		return `series/${series.slug}${query}`;
	});
	const severalNovels = $derived((issue?.novels?.length ?? 0) > 1);
	const otherEditions = $derived(
		(issue?.editions ?? [])
			.filter((other) => other.issue_id !== issue?.id)
			.map((other) => ({ ...other, titles: sharedTitles(other) }))
	);
	const isInCollection = $derived(entry !== null);
	/** A new copy has a negative ID as long as it waits on the device. */
	const isOnServer = $derived(entry !== null && entry.id > 0);
	const needsCondition = $derived(status !== 'wanted' || entry?.condition_grade != null);
	const noteLength = $derived(countCollectionNoteCharacters(notes));
	const editions = $derived(issue ? editionOptions(issue, entry) : []);
	const edition = $derived(
		chosenEdition ?? (issue ? initialEditionChoice(issue, entry, status) : 'any')
	);

	/** Titles that the other issue shares with this one, unless it contains all of them. */
	function sharedTitles(other: IssueEdition): string | null {
		const novels = issue?.novels ?? [];
		const shared = novels.filter((novel) => other.novel_ids.includes(novel.id));
		return shared.length < novels.length
			? shared.map((novel) => `„${novel.title}“`).join(', ')
			: null;
	}

	function selectEntry(selected: CollectionEntry | null) {
		entry = selected;
		conditionGrade = selected?.condition_grade ?? 'Z2';
		status = selected?.status === 'missing' || !selected ? 'owned' : selected.status;
		notes = selected?.notes ?? '';
		chosenEdition = null;
		entryMessage = null;
	}

	$effect(() => {
		const currentIssueId = issueId;
		const authenticationLoading = auth.isLoading;
		const authenticated = auth.isAuthenticated;
		if (authenticationLoading) return;
		untrack(() => {
			loadIssue(currentIssueId, authenticated);
		});
	});

	async function loadReadingStatus(loadedIssue: Issue) {
		readNovelIds = null;
		const novels = loadedIssue.novels ?? [];
		const loaded = await Promise.all(novels.map((novel) => fetchReadingStatus(novel.id))).catch(
			() => null
		);
		if (!loaded || issue?.id !== loadedIssue.id) return;
		readNovelIds = new Set(
			loaded.filter((saved) => saved.status === 'read').map((saved) => saved.novel_id)
		);
	}

	// Without its series the page still leads to all series, so a failure is not reported.
	async function loadSeries(loadedIssue: Issue) {
		const allSeries = await fetchSeries().catch(() => []);
		if (issue?.id === loadedIssue.id) {
			series = allSeries.find((candidate) => candidate.id === loadedIssue.series_id) ?? null;
		}
	}

	async function loadIssue(currentIssueId: number, authenticated: boolean) {
		const load = ++latestLoad;
		// It was about the issue that is left now.
		question = null;
		notFound = !isPossibleId(currentIssueId);
		loading = !notFound;
		loadError = null;
		issue = null;
		// Reset collection state before lookup to avoid stale data
		entries = [];
		selectEntry(null);
		series = undefined;
		if (notFound) return;
		try {
			const loadedIssue = await fetchIssue(currentIssueId);
			// The user may have gone on to a neighbour in the meantime.
			if (load !== latestLoad) return;
			issue = loadedIssue;
			void loadSeries(issue);
			if (authenticated) void loadReadingStatus(issue);

			// Try to load collection entry for this issue (if authenticated)
			if (authenticated) {
				try {
					const loadedEntries = await fetchCollectionEntriesByIssue(currentIssueId);
					if (load !== latestLoad) return;
					entries = loadedEntries;
					selectEntry(entries[0] ?? null);
				} catch {
					// Not critical if collection lookup fails
				}
			}
		} catch (e) {
			if (load !== latestLoad) return;
			notFound = isNotFound(e);
			if (!notFound) loadError = errorMessage(e, 'Das Heft konnte nicht geladen werden.');
		} finally {
			if (load === latestLoad) loading = false;
		}
	}

	async function handleAdd() {
		if (!issue) return;
		const shown = issue;
		saving = true;
		entryMessage = null;
		try {
			const created = await addToCollection({
				...newEntryEdition(issue, edition),
				condition_grade: needsCondition ? conditionGrade : undefined,
				status,
				notes
			});
			if (issue !== shown) return;
			entries = [...entries, created];
			selectEntry(created);
			entryMessage = saved(created, 'Zur Sammlung hinzugefügt.');
		} catch (e) {
			if (issue === shown)
				entryMessage = {
					kind: 'error',
					text: errorMessage(e, 'Das Heft konnte nicht hinzugefügt werden.')
				};
		} finally {
			saving = false;
		}
	}

	/** Without an answer of the server, the change waits on the device. */
	function saved(result: CollectionEntry, text: string): ActionResult {
		return {
			kind: 'success',
			text:
				result.sync_state === 'pending'
					? 'Auf diesem Gerät gespeichert. LILLY überträgt die Änderung automatisch, sobald es geht.'
					: text
		};
	}

	async function storeChanges() {
		if (!issue || !entry) return;
		const shown = issue;
		const updated = await updateCollectionEntry(entry.id, {
			...changedEntryEdition(issue, entry, edition),
			condition_grade: needsCondition ? conditionGrade : undefined,
			status,
			notes
		});
		if (issue !== shown) return;
		entries = entries.map((candidate) =>
			confirmedEntryId(candidate.id) === updated.id ? updated : candidate
		);
		selectEntry(updated);
		entryMessage = saved(updated, 'Gespeichert.');
	}

	async function handleUpdate() {
		entryMessage = null;
		if (entry && losesPhotos(entry, status, photoCount)) {
			question = { kind: 'photos', entry };
			return;
		}
		const shown = issue;
		saving = true;
		try {
			await storeChanges();
		} catch (e) {
			if (issue === shown)
				entryMessage = {
					kind: 'error',
					text: errorMessage(e, 'Die Änderungen konnten nicht gespeichert werden.')
				};
		} finally {
			saving = false;
		}
	}

	async function removeEntry() {
		const removed = question?.entry;
		if (!removed) return;
		const shown = issue;
		await deleteCollectionEntry(removed.id);
		if (issue !== shown) return;
		entries = entries.filter((candidate) => candidate.id !== removed.id);
		selectEntry(entries[0] ?? null);
		entryMessage = { kind: 'success', text: 'Exemplar entfernt.' };
	}

	async function closeQuestion() {
		question = null;
		await tick();
		// The button that opened the question disappears with the last copy.
		if (document.activeElement === document.body) collectionHeading?.focus();
	}

	function handleNotesInput(event: Event) {
		const textarea = event.currentTarget as HTMLTextAreaElement;
		notes = limitCollectionNote(textarea.value);
		if (textarea.value !== notes) textarea.value = notes;
	}
</script>

<svelte:head>
	<title>{issue?.title ?? (notFound ? 'Heft nicht gefunden' : 'Heft')} – LILLY</title>
</svelte:head>

<div class={auth.isAuthenticated ? 'member-content' : 'public-wrap issue-page'}>
	{#if loading}
		<p data-testid="loading-indicator">Lade Heft...</p>
	{:else if notFound}
		<PageNotice
			heading="Heft nicht gefunden"
			text="Dieses Heft gibt es nicht, oder seine Serie ist noch nicht freigegeben."
			testid="issue-not-found"
		/>
	{:else if loadError}
		<PageNotice
			heading="Da ist etwas schiefgegangen"
			text={loadError}
			onretry={() => loadIssue(issueId, auth.isAuthenticated)}
			testid="error-message"
		/>
	{:else if issue}
		<div class={auth.isAuthenticated ? 'member-issue' : undefined}>
			<nav
				class="mb-6 flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-1 text-sm"
				style="color: var(--text-secondary);"
				aria-label="Hefte der Serie"
			>
				{#if series !== undefined}
					<a href={resolve(seriesPath)} class="link py-1" data-testid="issue-series-link">
						{#if !auth.isAuthenticated}<img class="ink-icon" src="/public/back.svg" alt="" />{/if}
						{series ? series.name : 'Alle Serien'}
					</a>
				{/if}
				<div class="ml-auto flex flex-wrap gap-x-6">
					{#if issue.previous}
						<a
							href={resolve(`issues/${issue.previous.id}`)}
							class="link py-1"
							data-testid="previous-issue-link"
						>
							← Heft #{issueNumberLabel(issue.previous)}
						</a>
					{/if}
					{#if issue.next}
						<a
							href={resolve(`issues/${issue.next.id}`)}
							class="link py-1"
							data-testid="next-issue-link"
						>
							Heft #{issueNumberLabel(issue.next)} →
						</a>
					{/if}
				</div>
			</nav>

			{#if !auth.isAuthenticated}
				<IssueIntro {issue} {series} />
			{:else}
				<header class="issue-overview" data-testid="issue-detail-header">
					<IssueCover
						src={issue.cover_local_path}
						cover_edition={issue.cover_edition}
						issue_number={issue.issue_number}
						issue_number_end={issue.issue_number_end}
						title={issue.title}
						series_name={series?.name}
						class="w-full aspect-[2/3] rounded shadow-md"
						priority
						testid="issue-detail-cover"
					/>

					<div>
						<p class="tagline mb-2" data-testid="issue-detail-number">
							{[`Heft #${issueNumberLabel(issue)}`, editionLabel(issue, 'owned')]
								.filter(Boolean)
								.join(' · ')}
						</p>
						<h1 class="text-3xl font-bold mb-2" style="color: var(--text-primary);">
							{issue.title}
						</h1>
						{#if issue.authors?.length}
							<p class="text-sm mb-1" style="color: var(--text-secondary);">
								{issue.authors.join(', ')}
							</p>
						{/if}
						{#if issue.published_at}
							<p class="text-sm" style="color: var(--text-tertiary);">
								{new Date(issue.published_at).toLocaleDateString('de-DE', { timeZone: 'UTC' })}
							</p>
						{/if}
						{#if issue.cycle}
							<p class="text-sm mt-1" style="color: var(--text-tertiary);">
								Zyklus: {issue.cycle}
							</p>
						{/if}
						{#if issue.keywords?.length}
							<div class="flex flex-wrap gap-1 mt-2">
								{#each issue.keywords as kw (kw)}
									<span
										class="px-2 py-0.5 text-xs rounded-full"
										style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-secondary);"
									>
										{kw}
									</span>
								{/each}
							</div>
						{/if}
					</div>
				</header>
			{/if}

			{#if otherEditions.length > 0}
				<section
					class="glass-elevated mb-6 rounded-lg p-6"
					aria-labelledby="other-editions-heading"
					data-testid="other-editions"
				>
					<h2
						id="other-editions-heading"
						class="mb-3 text-lg font-semibold"
						style="color: var(--text-primary);"
					>
						Auch erschienen als
					</h2>
					<ul class="space-y-1 text-sm">
						{#each otherEditions as other (other.issue_id)}
							<li style="color: var(--text-secondary);">
								<a href={resolve(`issues/${other.issue_id}`)} class="link inline-block py-1">
									{other.edition.name}, Band {issueNumberLabel(other)}
								</a>
								{other.identification ? `(${other.identification})` : ''}
								{other.titles ? `mit ${other.titles}` : ''}
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			<!-- Collection panel (only when authenticated) -->
			{#if auth.isAuthenticated}
				<section
					class="glass-elevated rounded-lg p-6 mb-6"
					aria-labelledby="reading-heading"
					data-testid="issue-detail-reading-panel"
				>
					<h2
						id="reading-heading"
						class="text-lg font-semibold mb-3"
						style="color: var(--text-primary);"
					>
						Lesestatus
					</h2>
					<ReadingStatus
						novels={issue.novels}
						read_novel_ids={readNovelIds}
						onsaved={(saved) => (readNovelIds = applyReadingStatus(readNovelIds, saved))}
					/>
				</section>
				<section
					class="glass-elevated rounded-lg p-6 mb-6"
					data-testid="issue-detail-collection-panel"
				>
					<h2
						bind:this={collectionHeading}
						tabindex="-1"
						class="text-lg font-semibold mb-4"
						style="color: var(--text-primary);"
					>
						{isInCollection ? 'In deiner Sammlung' : 'Zur Sammlung hinzufügen'}
					</h2>

					{#if entries.length > 0}
						<div class="mb-5" data-testid="issue-edition-list">
							<h3 class="mb-2 text-sm font-semibold">Deine Exemplare</h3>
							<div class="flex flex-wrap gap-2">
								{#each entries as candidate (candidate.id)}
									<button
										type="button"
										aria-pressed={entry?.id === candidate.id}
										onclick={() => selectEntry(candidate)}
										class="cursor-pointer rounded-lg px-3 py-2 text-left text-xs"
										style={entry?.id === candidate.id
											? 'background: var(--color-brand-500); color: #000;'
											: 'background: var(--glass); color: var(--text-secondary);'}
									>
										{#if editionLabel(candidate, candidate.status)}
											<span class="block font-semibold">
												{editionLabel(candidate, candidate.status)}
											</span>
										{/if}
										<span>
											{candidate.issue_id === issue.id
												? ''
												: `Band ${issueNumberLabel(candidate)} · `}Exemplar {candidate.copy_number ??
												'–'}
										</span>
									</button>
								{/each}
								<button
									type="button"
									onclick={() => selectEntry(null)}
									class="cursor-pointer rounded-lg px-3 py-2 text-xs"
									style="border: 1px dashed var(--glass-border); color: var(--text-secondary);"
								>
									+ Weiteres Exemplar
								</button>
							</div>
						</div>
					{/if}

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
							>
								{label}
							</button>
						{/each}
					</div>

					<!-- Condition -->
					{#if needsCondition}
						<p class="text-xs mb-2" style="color: var(--text-tertiary);">Zustand</p>

						<ConditionChips
							value={conditionGrade}
							onchange={(grade: ConditionGrade) => (conditionGrade = grade)}
						/>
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
							id="detail-edition"
							options={editions}
							value={edition}
							{status}
							onchange={(choice) => (chosenEdition = choice)}
						/>
					{/if}

					<!-- Notes -->
					<label
						for="detail-notes"
						class="block text-xs mt-4 mb-1"
						style="color: var(--text-tertiary);"
					>
						Notizen
					</label>
					<textarea
						id="detail-notes"
						value={notes}
						oninput={handleNotesInput}
						rows="3"
						aria-describedby="detail-notes-hint"
						class="input w-full text-sm resize-none"
						placeholder="Optional, z. B. Variantcover oder Aufkleber"></textarea>

					<p id="detail-notes-hint" class="mt-1 text-[10px]" style="color: var(--text-tertiary);">
						Leeren und speichern entfernt die Notiz. {noteLength}/{MAX_COLLECTION_NOTE_LENGTH}
					</p>

					<!-- Actions -->
					<div class="flex gap-3 mt-4">
						{#if isInCollection}
							<button
								type="button"
								class="flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold cursor-pointer"
								style="background: var(--color-brand-500); color: #000;"
								disabled={saving}
								onclick={handleUpdate}
							>
								{saving ? 'Speichern...' : 'Speichern'}
							</button>
							{#if isOnServer}
								<button
									type="button"
									class="rounded-lg px-4 py-2.5 text-sm cursor-pointer"
									style="background: var(--glass); border: 1px solid var(--color-error-foreground); color: var(--color-error-foreground);"
									disabled={saving}
									onclick={() => {
										entryMessage = null;
										if (entry) question = { kind: 'remove', entry };
									}}
								>
									Entfernen
								</button>
							{/if}
						{:else}
							<button
								type="button"
								class="flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold cursor-pointer"
								style="background: var(--color-brand-500); color: #000;"
								disabled={saving}
								onclick={handleAdd}
							>
								{saving ? 'Hinzufügen...' : 'Zur Sammlung hinzufügen'}
							</button>
						{/if}
					</div>
					<ActionMessage result={entryMessage} testid="entry-message" />

					{#if isInCollection && !isOnServer}
						<p class="mt-4 text-xs" style="color: var(--text-tertiary);">
							Eigene Fotos und das Entfernen sind möglich, sobald dieses Exemplar übertragen ist.
							Lade die Seite danach neu.
						</p>
					{:else if entry && entry.status !== 'wanted' && status !== 'wanted'}
						<PhotoUploader entryId={entry.id} onphotoschange={(count) => (photoCount = count)} />
					{:else if entry}
						<p class="mt-4 text-xs" style="color: var(--text-tertiary);">
							Eigene Fotos sind für vorhandene oder doppelte Exemplare verfügbar.
						</p>
					{:else}
						<p class="mt-4 text-xs" style="color: var(--text-tertiary);">
							Speichere das Exemplar zuerst, um eigene Fotos hinzuzufügen.
						</p>
					{/if}
				</section>
			{/if}

			{#each issue.novels ?? [] as novel (novel.id)}
				<NovelRating novel_id={novel.id} title={severalNovels ? novel.title : null} />
				<NovelComments novel_id={novel.id} title={severalNovels ? novel.title : null} />
			{/each}

			{#if auth.isAuthenticated}
				<section class="glass-elevated rounded-lg p-6 mb-6">
					<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
						Tausch-Verfügbarkeit
					</h2>
					<p class="text-sm" style="color: var(--text-tertiary);">
						Noch keine Tausch-Daten verfügbar.
					</p>
				</section>

				<!-- Wiki link -->
				{#if issue.source_wiki_url}
					<!-- eslint-disable svelte/no-navigation-without-resolve -->
					<a
						href={issue.source_wiki_url}
						target="_blank"
						rel="noopener noreferrer"
						class="link inline-block text-sm"
						data-testid="issue-detail-wiki-link"
					>
						Im Wiki ansehen ↗
					</a>
				{/if}
			{/if}
		</div>
	{/if}
</div>

{#if question?.kind === 'remove'}
	<ConfirmDialog
		heading="Eintrag entfernen?"
		confirm_label="Eintrag entfernen"
		onconfirm={removeEntry}
		onclose={closeQuestion}
	>
		<p>{entryName(question.entry)} wird aus deiner Sammlung entfernt.</p>
		<p>
			{removalLoss(question.entry.notes, question.entry.status === 'wanted' ? 0 : photoCount)}
		</p>
	</ConfirmDialog>
{:else if question?.kind === 'photos'}
	<ConfirmDialog
		heading="Fotos löschen?"
		confirm_label="Speichern und Fotos löschen"
		onconfirm={storeChanges}
		onclose={closeQuestion}
	>
		<p>Gesuchte Hefte haben keine Fotos. {photoLoss(photoCount)}</p>
	</ConfirmDialog>
{/if}

<style>
	.issue-overview {
		display: grid;
		grid-template-columns: minmax(6rem, 34%) minmax(0, 1fr);
		align-items: start;
		gap: clamp(0.875rem, 2.4vw, 2rem);
		margin-block: 0 1.5rem;
	}
	.issue-overview h1 {
		font-size: clamp(1.625rem, 3vw, 2.625rem);
	}
	@media (width>=63rem) {
		.member-issue {
			display: grid;
			grid-template-columns: minmax(0, 1.65fr) minmax(25rem, 1fr);
			gap: 0 2rem;
			align-items: start;
		}
		.member-issue > nav {
			grid-row: 1;
		}
		.member-issue > * {
			grid-column: 1/-1;
		}
		.member-issue .issue-overview {
			grid-column: 1;
			grid-row: 2;
			grid-template-columns: 40% minmax(0, 1fr);
		}
		.member-issue [data-testid='issue-detail-collection-panel'] {
			grid-column: 2;
			grid-row: 2/5;
		}
		.member-issue [data-testid='issue-detail-reading-panel'] {
			grid-column: 1;
			grid-row: 3;
		}
		.member-issue [data-testid='other-editions'] {
			grid-column: 1;
			grid-row: 4;
		}
	}
</style>
