<script lang="ts">
	import { untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		fetchReadingProgress,
		fetchReadNovelIds,
		type SeriesReadingProgress
	} from '#lib/api/reading.js';
	import { isIssueRead } from '#lib/collection/reading.js';
	import {
		editionLabel,
		editionParameter,
		findEdition,
		issueNumberLabel
	} from '#lib/collection/editions.js';
	import { seriesStatusLabel } from '#lib/collection/series-status.js';
	import EditionSwitch from '#lib/components/collection/EditionSwitch.svelte';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { fetchSeriesIssues, fetchSeries, type Series, type Issue } from '#lib/api/series.js';

	let series = $state.raw<Series | null>(null);
	let issues = $state<Issue[]>([]);
	let total = $state(0);
	let currentPage = $state(1);
	let loading = $state(true);
	let loadingIssues = $state(false);
	let notFound = $state(false);
	let loadError = $state<string | null>(null);
	let issuesError = $state.raw<{ page: number; text: string } | null>(null);
	let latestIssueRequest = 0;

	const auth = getAuthState();
	let readNovelIds = $state.raw<ReadonlySet<number>>(new Set());
	let readingProgress = $state.raw<SeriesReadingProgress | null>(null);

	const slug = $derived(page.params.slug ?? '');
	const editionKey = $derived(page.url.searchParams.get('edition'));
	/** Null while the series is unknown, or if the address names an unavailable edition. */
	const edition = $derived(series && findEdition(series, editionKey));

	// The page is public; personal reading data is added for signed-in users only.
	async function loadReading(currentSlug: string) {
		readNovelIds = new Set();
		readingProgress = null;
		const [novelIds, progress] = await Promise.all([
			fetchReadNovelIds(currentSlug),
			fetchReadingProgress()
		]).catch(() => [new Set<number>(), []] as const);
		if (slug !== currentSlug) return;
		readNovelIds = novelIds;
		readingProgress = progress.find((entry) => entry.series_slug === currentSlug) ?? null;
	}

	async function loadSeries(currentSlug: string) {
		series = null;
		notFound = false;
		loadError = null;
		loading = true;
		try {
			const found = (await fetchSeries()).find((candidate) => candidate.slug === currentSlug);
			if (slug !== currentSlug) return;
			if (found) series = found;
			else notFound = true;
		} catch (e) {
			if (slug !== currentSlug) return;
			loadError = errorMessage(e, 'Die Serie konnte nicht geladen werden.');
		} finally {
			if (slug === currentSlug) loading = false;
		}
	}

	async function loadIssues(p: number) {
		if (!series || !edition) return;
		const request = ++latestIssueRequest;
		loadingIssues = true;
		issuesError = null;
		try {
			const result = await fetchSeriesIssues(series.slug, p, undefined, editionParameter(edition));
			if (request !== latestIssueRequest) return;
			issues = result.data;
			total = result.total;
			currentPage = p;
		} catch (e) {
			if (request !== latestIssueRequest) return;
			issuesError = { page: p, text: errorMessage(e, 'Die Hefte konnten nicht geladen werden.') };
		} finally {
			if (request === latestIssueRequest) loadingIssues = false;
		}
	}

	function editionHref(key: string | undefined): string {
		const query = key ? `?${new URLSearchParams({ edition: key })}` : '';
		return resolve(`series/${slug}${query}`);
	}

	const totalPages = $derived(Math.ceil(total / 50));

	$effect(() => {
		const currentSlug = slug;
		untrack(() => void loadSeries(currentSlug));
	});

	// Further pages follow from loadIssues().
	$effect(() => {
		void edition;
		issues = [];
		total = 0;
		currentPage = 1;
		untrack(() => void loadIssues(1));
	});

	$effect(() => {
		const currentSlug = slug;
		if (!currentSlug || !auth.isAuthenticated) return;
		untrack(() => void loadReading(currentSlug));
	});
</script>

<svelte:head>
	<title>
		{[
			series?.name ?? (notFound ? 'Serie nicht gefunden' : 'Serie'),
			edition?.is_main === false && edition.name
		]
			.filter(Boolean)
			.join(', ')} – LILLY
	</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	<ExploreNavigation />
	{#if loading}
		<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Serie...</p>
	{:else if notFound}
		<PageNotice
			heading="Serie nicht gefunden"
			text="Diese Serie gibt es nicht, oder sie ist noch nicht freigegeben."
			testid="series-not-found"
		/>
	{:else if loadError}
		<PageNotice
			heading="Da ist etwas schiefgegangen"
			text={loadError}
			onretry={() => loadSeries(slug)}
			testid="error-message"
		/>
	{:else if series}
		<!-- Series Header -->
		<header class="mb-8" data-testid="series-header">
			<h1 class="text-2xl font-bold mb-2" style="color: var(--text-primary);">
				{series.name}
			</h1>
			<div class="flex flex-wrap gap-4 text-sm" style="color: var(--text-secondary);">
				{#if series.publisher}
					<span>Verlag: {series.publisher}</span>
				{/if}
				{#if series.genre}
					<span>Genre: {series.genre}</span>
				{/if}
				{#if series.frequency}
					<span>Erscheinungsweise: {series.frequency}</span>
				{/if}
				<span data-testid="series-status">
					Status: {seriesStatusLabel(series.status) ?? 'unbekannt'}
				</span>
				{#if series.total_issues}
					<span>{series.total_issues} Hefte</span>
				{/if}
			</div>
			{#if readingProgress}
				<div class="glass-elevated mt-4 rounded-lg p-4" data-testid="series-reading-progress">
					<h2 class="mb-2 text-sm font-semibold" style="color: var(--text-primary);">
						Lesefortschritt
					</h2>
					<ReadingProgressBar {...readingProgress} />
				</div>
			{/if}
		</header>

		<EditionSwitch {series} selected={editionKey} href={editionHref}>
			{#if edition}
				{edition.name}{edition.identification ? ` (${edition.identification})` : ''}{total > 0
					? `: ${total} ${total === 1 ? 'Heft' : 'Hefte'}`
					: ''}
			{/if}
		</EditionSwitch>

		<!-- Issue Grid -->
		{#if loadingIssues && issues.length === 0}
			<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Hefte …</p>
		{:else if edition && !issuesError && issues.length === 0}
			<p style="color: var(--text-secondary);" data-testid="empty-issues">
				{edition.is_main
					? 'Noch keine Hefte verfügbar.'
					: `Für die Ausgabe „${edition.name}“ sind noch keine Hefte verfügbar.`}
			</p>
		{:else if issues.length > 0}
			<div
				class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4"
				data-testid="issues-grid"
			>
				{#each issues as issue (issue.id)}
					<a
						href={resolve(`issues/${issue.id}`)}
						class="glass-elevated rounded-lg p-3 text-center"
						data-testid="issue-card"
					>
						<IssueCover
							src={issue.cover_local_path}
							cover_edition={issue.cover_edition}
							issue_number={issue.issue_number}
							issue_number_end={issue.issue_number_end}
							title={issue.title}
							series_name={series.name}
							class="mb-2 aspect-[3/4] w-full rounded"
						/>
						<p class="text-xs font-medium truncate" style="color: var(--text-primary);">
							{[`Nr. ${issueNumberLabel(issue)}`, editionLabel(issue, 'owned')]
								.filter(Boolean)
								.join(' · ')}
						</p>
						<p class="text-xs truncate" style="color: var(--text-secondary);">
							{issue.title}
						</p>
						{#if isIssueRead(issue, readNovelIds)}
							<p
								class="text-xs font-medium"
								style="color: var(--text-primary);"
								data-testid="issue-read"
							>
								<span aria-hidden="true">✓</span> Gelesen
							</p>
						{/if}
					</a>
				{/each}
			</div>

			<!-- Pagination -->
			{#if totalPages > 1}
				<nav
					class="flex justify-center gap-2 mt-8"
					aria-label="Seiten-Navigation"
					data-testid="pagination"
				>
					{#each Array.from({ length: totalPages }, (_, i) => i + 1) as p (p)}
						<button
							onclick={() => loadIssues(p)}
							class="px-3 py-1.5 rounded text-sm cursor-pointer transition-colors"
							style={p === currentPage
								? 'background-color: var(--color-brand-500); color: #000;'
								: 'background-color: var(--surface-raised); color: var(--text-secondary);'}
							aria-current={p === currentPage ? 'page' : undefined}
						>
							{p}
						</button>
					{/each}
				</nav>
			{/if}
		{/if}
		{#if issuesError}
			{@const failedPage = issuesError.page}
			<div
				class="notice-error mt-4 rounded-lg p-4 text-sm"
				role="alert"
				data-testid="error-message"
			>
				<p>{issuesError.text}</p>
				<button
					type="button"
					class="mt-2 cursor-pointer underline"
					onclick={() => loadIssues(failedPage)}
				>
					Erneut versuchen
				</button>
			</div>
		{/if}
	{/if}
</div>
