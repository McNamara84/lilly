<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page as currentPage } from '$app/state';
	import { errorMessage } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { fetchSeries, type Series } from '#lib/api/series.js';
	import {
		addWantedBulk,
		fetchWantedCandidates,
		type BulkWantedResult,
		type WantedCandidate
	} from '#lib/api/trades.js';
	import { editionLabel, findEdition, issueNumberLabel } from '#lib/collection/editions.js';
	import EditionSwitch from '#lib/components/collection/EditionSwitch.svelte';
	import ActionMessage, { type ActionResult } from '#lib/components/ui/ActionMessage.svelte';
	import { onDestroy, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const PER_PAGE = 50;

	let seriesList = $state.raw<Series[]>([]);
	let candidates = $state<WantedCandidate[]>([]);
	let selectedIds = new SvelteSet<number>();
	let search = $state('');
	let page = $state(1);
	let total = $state(0);
	let loadingSeries = $state(true);
	let loadingCandidates = $state(false);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let selectionMessage = $state.raw<ActionResult | null>(null);
	let loaded = false;
	let candidateRequest: AbortController | null = null;
	/** Not reactive: only tells whether an answer still belongs to the shown list. */
	let shownList = 0;

	// The address holds the selection, so that it survives a reload and going back.
	const seriesSlug = $derived(currentPage.url.searchParams.get('series'));
	const editionKey = $derived(currentPage.url.searchParams.get('edition'));
	const selectedSeries = $derived(seriesList.find((series) => series.slug === seriesSlug) ?? null);
	const selectedSeriesSlug = $derived(selectedSeries?.slug ?? '');
	/** Null while wishes accept any edition, or if the address names an unavailable one. */
	const edition = $derived(
		selectedSeries && editionKey !== null ? findEdition(selectedSeries, editionKey) : null
	);
	const canSearch = $derived(selectedSeries !== null && (editionKey === null || edition !== null));
	const availableCandidates = $derived(candidates.filter((candidate) => !candidate.is_wanted));

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			requireSignIn();
		} else if (auth.isAuthenticated && !loaded) {
			loaded = true;
			void loadSeries();
		}
	});

	$effect(() => {
		void selectedSeries;
		void editionKey;
		untrack(() => {
			cancelCandidateRequest();
			selectedIds.clear();
			candidates = [];
			page = 1;
			total = 0;
			void loadCandidates(1);
		});
	});

	async function loadSeries() {
		loadingSeries = true;
		error = null;
		try {
			seriesList = await fetchSeries();
		} catch (cause) {
			error = errorMessage(cause, 'Die Serien konnten nicht geladen werden.');
		} finally {
			loadingSeries = false;
		}
	}

	function selectionHref(series: string, key?: string): string {
		const query = new URLSearchParams({ series, ...(key ? { edition: key } : {}) });
		return resolve(series ? `trades/wanted/add?${query}` : 'trades/wanted/add');
	}

	function selectSeries(slug: string) {
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- selectionHref resolves the address
		void goto(selectionHref(slug), { reset: false });
	}

	async function loadCandidates(nextPage: number) {
		shownList++;
		selectionMessage = null;
		if (!canSearch) return;
		cancelCandidateRequest();
		const controller = new AbortController();
		candidateRequest = controller;
		loadingCandidates = true;
		error = null;
		try {
			const result = await fetchWantedCandidates(
				{
					series_slug: selectedSeriesSlug,
					edition: edition?.key,
					q: search.trim() || undefined,
					page: nextPage,
					per_page: PER_PAGE
				},
				controller.signal
			);
			if (candidateRequest !== controller) return;
			candidates = result.data;
			page = result.page;
			total = result.total;
			selectedIds.clear();
		} catch (cause) {
			if (controller.signal.aborted || candidateRequest !== controller) return;
			error = errorMessage(cause, 'Die fehlenden Hefte konnten nicht geladen werden.');
		} finally {
			if (candidateRequest === controller) {
				candidateRequest = null;
				loadingCandidates = false;
			}
		}
	}

	function cancelCandidateRequest() {
		candidateRequest?.abort();
		candidateRequest = null;
		loadingCandidates = false;
	}

	function toggleCandidate(issueId: number) {
		if (selectedIds.has(issueId)) selectedIds.delete(issueId);
		else selectedIds.add(issueId);
	}

	function toggleAllVisible() {
		const availableIds = availableCandidates.map((candidate) => candidate.issue_id);
		const everySelected =
			availableIds.length > 0 && availableIds.every((id) => selectedIds.has(id));
		for (const id of availableIds) {
			if (everySelected) selectedIds.delete(id);
			else selectedIds.add(id);
		}
	}

	async function addSelection() {
		if (selectedIds.size === 0) return;
		const list = shownList;
		saving = true;
		selectionMessage = null;
		try {
			const result = await addWantedBulk([...selectedIds], edition !== null);
			const entryIds = new Map(
				[...result.created, ...result.unchanged].map((item) => [item.issue_id, item.entry_id])
			);
			const rejectedIds = new Set(result.rejected.map((item) => item.issue_id));
			candidates = candidates
				.filter((candidate) => !rejectedIds.has(candidate.issue_id))
				.map((candidate) => {
					const entryId = entryIds.get(candidate.issue_id);
					return entryId ? { ...candidate, is_wanted: true, wanted_entry_id: entryId } : candidate;
				});
			if (list !== shownList) return;
			selectedIds.clear();
			selectionMessage = summarize(result);
		} catch (cause) {
			if (list === shownList)
				selectionMessage = {
					kind: 'error',
					text: errorMessage(cause, 'Die Wünsche konnten nicht gespeichert werden.')
				};
		} finally {
			saving = false;
		}
	}

	function summarize({ created, unchanged, rejected }: BulkWantedResult): ActionResult {
		const parts = [
			{ count: created.length, label: 'hinzugefügt' },
			{ count: unchanged.length, label: 'bereits vorhanden' },
			{ count: rejected.length, label: 'abgelehnt' }
		]
			.filter(({ count }) => count > 0)
			.map(({ count, label }, index) => {
				const noun = count === 1 ? ' Heft' : ' Hefte';
				return `${count}${index === 0 ? noun : ''} ${label}`;
			});
		return {
			kind: created.length + unchanged.length > 0 ? 'success' : 'error',
			text: `${parts.join(', ')}.`
		};
	}

	function handleSearch(event: SubmitEvent) {
		event.preventDefault();
		void loadCandidates(1);
	}

	onDestroy(cancelCandidateRequest);
</script>

<svelte:head>
	<title>Wünsche hinzufügen – LILLY</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	<header class="mb-6">
		<a href={resolve('trades/wanted')} class="link text-sm"> ← Zurück zur Wunschliste </a>
		<h1 class="mt-3 text-2xl font-bold">Wünsche hinzufügen</h1>
		<p class="mt-1 text-sm" style="color: var(--text-secondary);">
			Wähle fehlende Hefte einzeln oder gesammelt aus.
		</p>
	</header>

	{#if error}
		<div class="glass-elevated mb-4 rounded-lg p-4" role="alert" data-testid="wanted-add-error">
			<p style="color: var(--color-error-foreground);">{error}</p>
		</div>
	{/if}

	{#if loadingSeries}
		<p data-testid="series-loading">Lade Serien …</p>
	{:else if seriesList.length === 0}
		<p class="glass-elevated rounded-lg p-6" data-testid="series-empty">
			Noch keine aktiven Serien verfügbar.
		</p>
	{:else}
		<section class="glass-elevated mb-6 rounded-lg p-4" aria-labelledby="series-selection-title">
			<h2 id="series-selection-title" class="mb-3 text-lg font-semibold">Serie und Suche</h2>
			<div class="grid grid-cols-1 gap-4 md:grid-cols-[minmax(12rem,20rem)_1fr]">
				<div>
					<label for="wanted-series" class="mb-1 block text-sm">Serie</label>
					<select
						id="wanted-series"
						value={selectedSeriesSlug}
						onchange={(event) => selectSeries(event.currentTarget.value)}
						class="input w-full"
						data-testid="series-select"
					>
						<option value="">Bitte wählen</option>
						{#each seriesList as series (series.id)}
							<option value={series.slug}>{series.name}</option>
						{/each}
					</select>
				</div>
				<form onsubmit={handleSearch}>
					<label for="wanted-search" class="mb-1 block text-sm">Titel oder Autor</label>
					<div class="flex gap-2">
						<input
							id="wanted-search"
							bind:value={search}
							disabled={!canSearch}
							maxlength="200"
							class="input min-w-0 flex-1"
						/>
						<button
							type="submit"
							disabled={!canSearch || loadingCandidates}
							class="rounded-lg px-4 py-2 disabled:opacity-50"
							style="background: var(--color-brand-500); color: #000;"
						>
							Suchen
						</button>
					</div>
				</form>
			</div>
		</section>

		{#if seriesSlug && !selectedSeries}
			<p class="glass-elevated mb-6 rounded-lg p-4" role="alert" data-testid="series-unknown">
				Diese Serie ist nicht verfügbar. Wähle eine andere aus.
			</p>
		{/if}
		{#if selectedSeries}
			<EditionSwitch
				series={selectedSeries}
				selected={editionKey}
				href={(key) => selectionHref(selectedSeriesSlug, key)}
				any_label="Jede Auflage"
			>
				{#if edition}
					Fehlende Hefte der {edition.name}. Deine Wünsche gelten nur für diese Auflage. In der
					Sammlung kannst du sie später auf jede Auflage erweitern.
				{:else}
					Romane, die dir in jeder Auflage fehlen. Deine Wünsche gelten für jede Auflage.
				{/if}
			</EditionSwitch>
		{/if}
	{/if}

	{#if candidates.length > 0 && !loadingCandidates}
		<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
			<button
				type="button"
				onclick={toggleAllVisible}
				class="cursor-pointer rounded-lg px-3 py-2 text-sm"
				style="background: var(--glass); border: 1px solid var(--glass-border);"
				data-testid="toggle-all"
			>
				Alle verfügbaren auf dieser Seite auswählen
			</button>
			<button
				type="button"
				disabled={selectedIds.size === 0 || saving}
				onclick={addSelection}
				class="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
				style="background: var(--color-brand-500); color: #000;"
				data-testid="add-selection"
			>
				{saving ? 'Speichere …' : `${selectedIds.size} ausgewählte hinzufügen`}
			</button>
		</div>
	{/if}
	<!-- It stays when all issues were rejected and the list is empty. -->
	<div class={[selectionMessage && '-mt-2 mb-4']}>
		<ActionMessage result={selectionMessage} testid="selection-message" />
	</div>

	{#if loadingCandidates}
		<p data-testid="candidates-loading">Lade fehlende Hefte …</p>
	{:else if canSearch && !error && candidates.length === 0}
		<div class="glass-elevated rounded-lg p-8 text-center" data-testid="candidates-empty">
			Keine fehlenden Hefte für diese Auswahl gefunden.
		</div>
	{:else if candidates.length > 0}
		<ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="candidate-list">
			{#each candidates as candidate (candidate.issue_id)}
				<!-- The flat list background needs no separate backdrop layer for each result. -->
				<li
					class="glass-elevated rounded-lg p-4"
					style="backdrop-filter: none;"
					data-testid="candidate-item"
				>
					<label class="flex cursor-pointer items-start gap-3">
						<input
							type="checkbox"
							checked={candidate.is_wanted || selectedIds.has(candidate.issue_id)}
							disabled={candidate.is_wanted}
							onchange={() => toggleCandidate(candidate.issue_id)}
							class="mt-1"
						/>
						<span>
							<span class="block text-xs" style="color: var(--text-tertiary);">
								{[
									candidate.series_name,
									editionLabel(candidate, 'missing'),
									`#${issueNumberLabel(candidate)}`
								]
									.filter(Boolean)
									.join(' · ')}
							</span>
							<span class="block font-semibold">{candidate.title}</span>
							{#if candidate.is_wanted}
								<span class="mt-1 block text-xs" style="color: var(--color-warning);">
									Bereits auf der Wunschliste
								</span>
							{/if}
						</span>
					</label>
				</li>
			{/each}
		</ul>

		{#if page > 1 || page * PER_PAGE < total}
			<nav class="mt-6 flex justify-center gap-3" aria-label="Kandidatenseiten">
				<button
					type="button"
					disabled={page <= 1}
					onclick={() => loadCandidates(page - 1)}
					class="rounded px-3 py-2 disabled:opacity-50"
				>
					Zurück
				</button>
				<button
					type="button"
					disabled={page * PER_PAGE >= total}
					onclick={() => loadCandidates(page + 1)}
					class="rounded px-3 py-2 disabled:opacity-50"
				>
					Weiter
				</button>
			</nav>
		{/if}
	{/if}
</div>
