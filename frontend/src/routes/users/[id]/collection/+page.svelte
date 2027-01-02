<script lang="ts">
	import { issueNumberLabel, numberedEditionLabel } from '#lib/collection/editions.js';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { fetchPublicCollection, type PublicCollectionEntry } from '#lib/api/profile.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import CollectionNote from '#lib/components/collection/CollectionNote.svelte';
	import PageNavigation from '#lib/components/navigation/PageNavigation.svelte';
	import { errorMessage, isNotFound } from '#lib/errors/index.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { isPossibleId } from '#lib/utils/route-id.js';

	const PER_PAGE = 60;

	let entries = $state.raw<PublicCollectionEntry[]>([]);
	let total = $state(0);
	let currentPage = $state(1);
	let loading = $state(true);
	let notFound = $state(false);
	let error = $state<string | null>(null);
	let latestRequest = 0;

	const userId = $derived(Number(page.params.id));
	const totalPages = $derived(Math.ceil(total / PER_PAGE));

	$effect(() => {
		entries = [];
		void loadCollection(userId, 1);
	});

	async function loadCollection(targetUserId: number, targetPage: number) {
		const request = ++latestRequest;
		loading = true;
		notFound = false;
		error = null;
		if (!isPossibleId(targetUserId)) {
			notFound = true;
			loading = false;
			return;
		}

		try {
			const result = await fetchPublicCollection(targetUserId, targetPage, PER_PAGE);
			if (request !== latestRequest) return;
			if (result.data.length === 0 && targetPage > 1) {
				// Entries were removed while the collection was open.
				return await loadCollection(targetUserId, targetPage - 1);
			}
			entries = result.data;
			total = result.total;
			currentPage = targetPage;
		} catch (cause) {
			if (request !== latestRequest) return;
			entries = [];
			// The next attempt asks for the same page.
			currentPage = targetPage;
			if (isNotFound(cause)) notFound = true;
			else error = errorMessage(cause, 'Die Sammlung konnte nicht geladen werden.');
		} finally {
			if (request === latestRequest) loading = false;
		}
	}

	function statusLabel(status: PublicCollectionEntry['status']): string {
		if (status === 'owned') return 'Vorhanden';
		if (status === 'duplicate') return 'Doppelt/Tauschbar';
		return 'Gesucht';
	}
</script>

<svelte:head>
	<title>{notFound ? 'Sammlung nicht gefunden' : 'Öffentliche Sammlung'} – LILLY</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	<div class="browse entries mx-auto max-w-6xl">
		<a class="guest-only public-link mb-4" href={resolve('explore')}>
			<img class="ink-icon" src="/public/back.svg" alt="" />Alle Sammlungen
		</a>
		{#if !notFound && !error}
			<h1 class="mb-6 text-2xl font-bold">Öffentliche Sammlung</h1>
		{/if}

		{#if loading && entries.length === 0}
			<p data-testid="public-collection-loading">Sammlung wird geladen …</p>
		{:else if notFound}
			<PageNotice
				heading="Sammlung nicht gefunden"
				text="Diese Sammlung existiert nicht oder ist privat."
				testid="private-collection"
			/>
		{:else if error}
			<PageNotice
				heading="Da ist etwas schiefgegangen"
				text={error}
				onretry={() => loadCollection(userId, currentPage)}
				testid="error-message"
			/>
		{:else if entries.length === 0}
			<p data-testid="public-collection-empty">Diese öffentliche Sammlung ist noch leer.</p>
		{:else}
			<div
				class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
				aria-busy={loading}
				data-testid="public-collection-grid"
			>
				{#each entries as entry (`${entry.issue_id}-${entry.copy_number}`)}
					<article class="glass-elevated rounded-lg p-4" data-testid="public-collection-entry">
						<div class="flex gap-4">
							<IssueCover
								src={entry.cover_local_path}
								cover_edition={entry.cover_edition}
								issue_number={entry.issue_number}
								issue_number_end={entry.issue_number_end}
								title={entry.title}
								series_name={entry.series_name}
								class="h-36 w-24 shrink-0 rounded"
							/>
							<div class="min-w-0">
								<p class="text-xs" style="color: var(--text-tertiary);">
									{entry.series_name} #{issueNumberLabel(entry)}
								</p>
								<h2 class="font-semibold">
									<a href={resolve(`issues/${entry.issue_id}`)} class="link">{entry.title}</a>
								</h2>
								<p class="mt-2 text-xs">
									{statusLabel(entry.status)}{entry.condition_grade
										? ` · ${entry.condition_grade}`
										: ''}
								</p>
								<p class="mt-1 text-xs" style="color: var(--text-secondary);">
									{[numberedEditionLabel(entry, entry.status), `Exemplar ${entry.copy_number}`]
										.filter(Boolean)
										.join(' · ')}
								</p>
							</div>
						</div>
						<div class="mt-4 border-t pt-3" style="border-color: var(--glass-border);">
							<h3 class="mb-1 text-xs font-semibold uppercase tracking-wide">Persönliche Notiz</h3>
							<CollectionNote note={entry.notes} />
						</div>
					</article>
				{/each}
			</div>
			<PageNavigation
				page={currentPage}
				total_pages={totalPages}
				{loading}
				onselect={(target) => loadCollection(userId, target)}
				testid="public-collection-pagination"
			/>
		{/if}
	</div>
</div>
