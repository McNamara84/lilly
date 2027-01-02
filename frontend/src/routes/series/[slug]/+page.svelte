<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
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
		hasIssueNumber,
		issueNumberLabel
	} from '#lib/collection/editions.js';
	import { seriesStatusLabel } from '#lib/collection/series-status.js';
	import EditionSwitch from '#lib/components/collection/EditionSwitch.svelte';
	import SeriesLogo from '#lib/components/collection/SeriesLogo.svelte';
	import { featured } from '#lib/components/public/featured.svelte.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
	import PageNavigation from '#lib/components/navigation/PageNavigation.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { parsePageNumber } from '#lib/page-number.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import {
		fetchSeries,
		fetchSeriesIssues,
		findIssuePage,
		type Issue,
		type Series
	} from '#lib/api/series.js';

	const HIGHLIGHT_MS = 3_000;

	let series = $state.raw<Series | null>(null);
	let issues = $state<Issue[]>([]);
	let total = $state(0);
	let perPage = $state(1);
	/** Page of the shown issues. It differs from the address while that page is loading or missing. */
	let currentPage = $state(1);
	let loading = $state(true);
	let loadingIssues = $state(false);
	let notFound = $state(false);
	let loadError = $state<string | null>(null);
	let issuesError = $state<string | null>(null);
	let latestIssueRequest = 0;

	/** What the user asked for on a page that is still loading. Without an issue, it is the start. */
	let destination: { page: number; issue_number: number | null } | null = null;
	let issuesHeading = $state<HTMLElement>();
	let issueNumber = $state('');
	let jumpError = $state<string | null>(null);
	let latestJump = 0;
	let highlightedId = $state<number | null>(null);
	let highlightTimer: ReturnType<typeof setTimeout> | undefined;

	const auth = getAuthState();
	let readNovelIds = $state.raw<ReadonlySet<number>>(new Set());
	let readingProgress = $state.raw<SeriesReadingProgress | null>(null);

	const slug = $derived(page.params.slug ?? '');
	const editionKey = $derived(page.url.searchParams.get('edition'));
	/** Null while the series is unknown, or if the address names an unavailable edition. */
	const edition = $derived(series && findEdition(series, editionKey));
	const requestedPage = $derived(parsePageNumber(page.url.searchParams));
	const totalPages = $derived(Math.ceil(total / perPage));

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

	async function loadIssues(target: number) {
		if (!series || !edition) return;
		const request = ++latestIssueRequest;
		loadingIssues = true;
		issuesError = null;
		try {
			const result = await fetchSeriesIssues(
				series.slug,
				target,
				undefined,
				editionParameter(edition)
			);
			if (request !== latestIssueRequest) return;
			const lastPage = Math.max(1, Math.ceil(result.total / result.per_page));
			if (target > lastPage) {
				await openAddress(lastPage, true);
				return;
			}
			issues = result.data;
			total = result.total;
			perPage = result.per_page;
			currentPage = target;
			await showDestination();
		} catch (e) {
			if (request !== latestIssueRequest) return;
			issuesError = errorMessage(e, 'Die Hefte konnten nicht geladen werden.');
		} finally {
			if (request === latestIssueRequest) loadingIssues = false;
		}
	}

	/** Names a page of an edition in the address. Defaults are left out. */
	function issuesQuery(editionKey: string | null | undefined, target = 1): string {
		const params = new URLSearchParams({
			...(editionKey && { edition: editionKey }),
			...(target > 1 && { page: String(target) })
		});
		return params.size > 0 ? `?${params}` : '';
	}

	function openAddress(target: number, replace = false) {
		return goto(resolve(`series/${slug}${issuesQuery(editionKey, target)}`), {
			reset: false,
			...(replace && { replace })
		});
	}

	/** Loads a page and then moves on to its start or to one of its issues. */
	function openPage(target: number, issue_number: number | null = null) {
		destination = { page: target, issue_number };
		// After a failure, the address names the page already.
		if (target === requestedPage) void loadIssues(target);
		else void openAddress(target);
	}

	/** After the first visit or a step in the browser history, the position stays as it is. */
	async function showDestination() {
		const reached = destination;
		destination = null;
		if (reached?.page !== currentPage) return;
		await tick();
		const { issue_number } = reached;
		const issue =
			issue_number === null ? null : issues.find((item) => hasIssueNumber(item, issue_number));
		if (issue) showIssue(issue);
		else reveal(issuesHeading, 'start');
	}

	function reveal(element: HTMLElement | null | undefined, block: 'start' | 'center') {
		element?.focus({ preventScroll: true });
		element?.scrollIntoView({ block });
	}

	function showIssue(issue: Issue) {
		clearTimeout(highlightTimer);
		highlightedId = issue.id;
		highlightTimer = setTimeout(() => (highlightedId = null), HIGHLIGHT_MS);
		reveal(document.getElementById(issueElementId(issue)), 'center');
	}

	const issueElementId = (issue: Issue) => `issue-${issue.id}`;

	async function jumpToIssue(event: SubmitEvent) {
		event.preventDefault();
		if (!series || !edition) return;
		const jump = ++latestJump;
		jumpError = null;
		const input = issueNumber.trim();
		if (!/^\d+$/.test(input)) {
			jumpError = 'Bitte gib eine Heftnummer ein.';
			return;
		}
		const number = Number(input);
		const shown = issues.find((issue) => hasIssueNumber(issue, number));
		if (shown) {
			if (currentPage === requestedPage) showIssue(shown);
			else openPage(currentPage, number);
			return;
		}
		try {
			const target = await findIssuePage(series.slug, number, editionParameter(edition));
			if (jump !== latestJump) return;
			if (target === null) jumpError = `Heft ${number} ist in dieser Liste nicht enthalten.`;
			else openPage(target, number);
		} catch (e) {
			if (jump !== latestJump) return;
			jumpError = errorMessage(e, 'Das Heft konnte nicht gesucht werden.');
		}
	}

	$effect(() => {
		const currentSlug = slug;
		untrack(() => void loadSeries(currentSlug));
	});

	// Unlike another page, another edition replaces the list at once.
	$effect(() => {
		void edition;
		issues = [];
		total = 0;
		currentPage = 1;
	});

	$effect(() => {
		void edition;
		const target = requestedPage;
		untrack(() => void loadIssues(target));
		// Answers for the previous address, or after leaving the page, no longer count.
		return () => {
			latestIssueRequest++;
			latestJump++;
			jumpError = null;
		};
	});

	$effect(() => () => clearTimeout(highlightTimer));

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

<div
	class={auth.isAuthenticated
		? 'min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8'
		: 'public-wrap issue-list'}
>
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
		{#if !auth.isAuthenticated}
			<header class="masthead" data-testid="series-header">
				<a href={resolve('series')}><img src="/public/back-light.svg" alt="" />Alle Serien</a>
				<div class="details">
					<div class="logo"><SeriesLogo series_name={series.name} logo={series.logo} /></div>
					<div>
						<p class="category">
							{[series.genre, featured.some((item) => item.slug === slug) ? 'Hauptserie' : null]
								.filter(Boolean)
								.join('     /     ')}
						</p>
						<h1>{series.name}</h1>
						<div class="metadata">
							{#if series.publisher}<span>{series.publisher}</span>{/if}
							{#if series.frequency}<span>{series.frequency}</span>{/if}
							{#if series.total_issues}<span>{series.total_issues} Hefte</span>{/if}
							<span data-testid="series-status">
								Status: {seriesStatusLabel(series.status) ?? 'unbekannt'}
							</span>
						</div>
					</div>
				</div>
			</header>
		{:else}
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
		{/if}

		<EditionSwitch
			{series}
			selected={editionKey}
			href={(key) => resolve(`series/${slug}${issuesQuery(key)}`)}
		>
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
			<div class="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
				<h2
					bind:this={issuesHeading}
					tabindex="-1"
					class="text-lg font-semibold outline-none"
					data-testid="issues-heading"
				>
					Hefte{totalPages > 1 ? `, Seite ${currentPage} von ${totalPages}` : ''}
				</h2>
				{#if totalPages > 1}
					<form data-testid="issue-jump" onsubmit={jumpToIssue}>
						<div class="flex items-center gap-2 text-sm">
							<label for="issue-jump-input" class="font-medium">Heft Nr.</label>
							<input
								id="issue-jump-input"
								type="text"
								inputmode="numeric"
								maxlength="6"
								autocomplete="off"
								bind:value={issueNumber}
								class="input w-24"
								aria-invalid={jumpError ? 'true' : undefined}
								aria-describedby={jumpError ? 'issue-jump-error' : undefined}
								data-testid="issue-jump-input"
							/>
							<button
								type="submit"
								class="cursor-pointer rounded-lg px-4 py-2 font-semibold"
								style="background: var(--color-brand-500); color: #000;"
							>
								Zeigen
							</button>
						</div>
						{#if jumpError}
							<p
								id="issue-jump-error"
								class="mt-2 text-sm"
								style="color: var(--color-error-foreground);"
								role="alert"
								data-testid="issue-jump-error"
							>
								{jumpError}
							</p>
						{/if}
					</form>
				{/if}
			</div>
			<div
				class="covers grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4"
				data-testid="issues-grid"
			>
				{#each issues as issue (issue.id)}
					<a
						id={issueElementId(issue)}
						href={resolve(`issues/${issue.id}`)}
						class={[
							'issue-card',
							auth.isAuthenticated && 'glass-elevated rounded-lg p-3 text-center'
						]}
						data-highlighted={highlightedId === issue.id ? '' : undefined}
						data-testid="issue-card"
					>
						<IssueCover
							src={issue.cover_local_path}
							cover_edition={issue.cover_edition}
							issue_number={issue.issue_number}
							issue_number_end={issue.issue_number_end}
							title={issue.title}
							series_name={series.name}
							class={auth.isAuthenticated
								? 'mb-2 aspect-[3/4] w-full rounded'
								: 'shelf-cover w-full aspect-[2/3] mb-3 rounded-sm'}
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

			<PageNavigation
				page={currentPage}
				total_pages={totalPages}
				loading={loadingIssues}
				onselect={(target) => openPage(target)}
				testid="pagination"
			/>
		{/if}
		{#if issuesError}
			<div
				class="notice-error mt-4 rounded-lg p-4 text-sm"
				role="alert"
				data-testid="error-message"
			>
				<p>{issuesError}</p>
				<button
					type="button"
					class="mt-2 cursor-pointer underline"
					onclick={() => loadIssues(requestedPage)}
				>
					Erneut versuchen
				</button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.issue-list {
		padding-block: 2rem 3.5rem;
	}
	.masthead {
		background: var(--night);
		color: white;
		box-shadow: 0 0 0 100vmax var(--night);
		clip-path: inset(0 -100vmax);
		margin-block: -2rem 2rem;
		padding-block: 1.125rem 2rem;
	}
	.masthead a {
		display: inline-flex;
		align-items: center;
		gap: 0.625rem;
		min-height: 2.75rem;
		font-weight: 600;
	}
	.masthead a:hover,
	.issue-list .issue-card:hover p:last-child {
		text-decoration: underline;
		text-underline-offset: 0.2em;
	}
	.details {
		display: flex;
		align-items: center;
		gap: clamp(2rem, 4vw, 4rem);
		margin-top: 0.875rem;
	}
	.masthead h1 {
		font-size: clamp(2rem, 3.2vw, 2.875rem);
		margin-block: 0.5rem;
	}
	.category {
		color: var(--gold);
		font:
			700 1.0625rem/1.35 'Barlow Condensed',
			sans-serif;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		white-space: pre-wrap;
	}
	.metadata {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.25rem;
		color: var(--on-night-muted);
	}
	.logo {
		width: min(28vw, 19rem);
		flex-shrink: 0;
	}
	.logo :global([data-testid='series-logo']) {
		height: auto;
		aspect-ratio: 2.3/1;
	}
	.issue-list .covers {
		column-gap: clamp(1rem, 2vw, 1.625rem);
		row-gap: 2rem;
	}
	.issue-list .issue-card :global(.shelf-cover) {
		filter: drop-shadow(2px 4px 5px #18232a2b);
	}
	.issue-list .issue-card :global(img) {
		object-fit: contain;
		object-position: bottom;
	}
	.issue-list .issue-card p {
		overflow: visible;
		white-space: normal;
		font-size: 1.125rem;
		line-height: 1.36;
		font-weight: 700;
		color: var(--text-primary) !important;
	}
	.issue-list .issue-card p:first-of-type {
		font:
			700 1rem/1.4 'Barlow Condensed',
			sans-serif;
		letter-spacing: 0.07em;
		color: var(--link) !important;
		text-transform: uppercase;
		margin-bottom: 0.25rem;
	}
	@media (width < 48rem) {
		.details {
			flex-direction: column;
			align-items: start;
			gap: 1rem;
		}
		.logo {
			width: 11.5rem;
		}
		.metadata {
			font-size: 1rem;
		}
		.issue-list .issue-card p {
			font-size: 1rem;
		}
		.masthead {
			margin-bottom: 1.5rem;
			padding-block: 0.625rem 1.5rem;
		}
	}

	.issue-card[data-highlighted] {
		outline: 3px solid var(--link);
		outline-offset: 2px;
	}
</style>
