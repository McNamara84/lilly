<script lang="ts">
	import Landing from '#lib/components/public/Landing.svelte';
	import { getAuthState, performLogout } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		fetchCollection,
		type CollectionEntry,
		fetchCollectionStats,
		type CollectionStats
	} from '#lib/api/collection.js';
	import { fetchReadingProgress, type SeriesReadingProgress } from '#lib/api/reading.js';
	import ReleaseNotes from '#lib/components/changelog/ReleaseNotes.svelte';
	import StatsCard from '#lib/components/stats/StatsCard.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import SeriesProgress from '#lib/components/member/SeriesProgress.svelte';
	import TradeSpotlight from '#lib/components/member/TradeSpotlight.svelte';
	import Shelf from '#lib/components/member/Shelf.svelte';
	import { fetchOpenTrades, type Trade, fetchMatches, type TradeMatch } from '#lib/api/trades.js';
	import { getCachedDashboardStats, saveDashboardStats } from '#lib/offline/database.js';
	import { isNetworkFailure } from '#lib/offline/network.js';
	import { isCurrentOfflineSession, offlineSessionVersion } from '#lib/offline/session.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import type { CachedDashboardStats } from '#lib/offline/types.js';
	import { requireSignIn, takeOAuthReturn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const offline = getOfflineStatus();

	let stats = $state<CollectionStats | null>(null);
	let statsLoading = $state(true);
	let statsFailed = $state(false);
	let cached = $state.raw<CachedDashboardStats | null>(null);
	const totals = $derived(stats ?? cached);
	let statsRequest = 0;
	let statsUserId: number | null = null;
	let tradeMatches = $state.raw<TradeMatch[]>([]);
	let activeTrade = $state.raw<Trade>();
	let shelf = $state.raw<CollectionEntry[]>([]);
	let readingProgress = $state.raw<SeriesReadingProgress[]>([]);
	const readCount = $derived(readingProgress.reduce((sum, s) => sum + s.read_count, 0));
	let readingError = $state(false);

	// A session ending on the dashboard still takes the previous member to sign-in.
	let wasMember = false;
	$effect(() => {
		if (auth.isAuthenticated) wasMember = true;
		else if (wasMember && !auth.isLoading) requireSignIn();
	});

	$effect(() => {
		// `initAuth` reads the address to release a device that was signed out before.
		if (auth.isLoading || !auth.isAuthenticated) return;
		// Google and GitHub always lead to this page.
		if (!/[?&]oauth=(?:success|registered)(?:&|$)/.test(window.location.search)) return;
		const target = takeOAuthReturn();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- takeOAuthReturn allows only paths within LILLY
		if (target) void goto(target, { replace: true });
	});

	$effect(() => {
		if (!auth.user || !auth.isAuthenticated) return;
		const controller = new AbortController();
		const { signal } = controller;
		tradeMatches = [];
		activeTrade = undefined;
		shelf = [];
		readingProgress = [];
		if (offline.online) {
			void fetchOpenTrades({ per_page: 1 }, signal)
				.then(({ data }) => {
					if (!signal.aborted) activeTrade = data[0];
				})
				.catch(() => {
					/* Matching and collection data still work independently. */
				});
			void fetchMatches({ per_page: 3 }, signal)
				.then(({ data }) => {
					if (!signal.aborted) tradeMatches = data;
				})
				.catch(() => {
					/* Keep the link to the trade page. */
				});
		}
		void fetchCollection({ status: 'owned', per_page: 6, sort: 'added', sort_dir: 'desc' }, signal)
			.then(({ data }) => {
				if (!signal.aborted) shelf = data;
			})
			.catch(() => {
				/* The totals are available separately, including offline. */
			});
		void loadReadingProgress(signal);
		return () => controller.abort();
	});

	$effect(() => {
		// Fetch fresh figures after pending changes have synchronised on reconnect.
		if (auth.user && !offline.syncing) void loadStats();
		return () => {
			statsRequest++;
		};
	});

	async function loadReadingProgress(signal: AbortSignal) {
		readingError = false;
		try {
			const progress = await fetchReadingProgress();
			if (!signal.aborted) readingProgress = progress;
		} catch {
			if (!signal.aborted) readingError = true;
		}
	}

	async function loadStats() {
		const userId = auth.user?.id;
		if (!userId) return;
		const version = offlineSessionVersion();
		const request = ++statsRequest;
		const current = () =>
			request === statsRequest && auth.user?.id === userId && isCurrentOfflineSession(version);
		const show = (
			result: CollectionStats | null,
			saved: CachedDashboardStats | null,
			failed: boolean
		) => {
			stats = result;
			cached = saved;
			statsFailed = failed;
			statsLoading = false;
		};
		// Every synchronisation loads the figures again. Keep the old ones until the answer
		// arrives, but never show those of another account.
		if (statsUserId !== userId) show(null, null, false);
		statsUserId = userId;
		statsLoading = true;
		let failed = false;
		try {
			if (offline.online) {
				const result = await fetchCollectionStats();
				if (!current()) return;
				show(result, null, false);
				void saveDashboardStats(userId, result).catch(() => undefined);
				return;
			}
		} catch (error) {
			if (!current()) return;
			if (!isNetworkFailure(error)) {
				show(null, null, true);
				return;
			}
			failed = true;
		}
		const saved = await getCachedDashboardStats(userId).catch(() => null);
		if (current()) show(null, saved, failed);
	}

	async function handleLogout() {
		if ((await performLogout().catch(() => true)) === false) return;
		await goto(resolve('login'), { replace: true });
	}

	const hasCollection = $derived(
		stats !== null && (stats.total_owned > 0 || stats.total_duplicate > 0 || stats.total_wanted > 0)
	);
	// Series without own entries only appear once something has been read in them.
	const shownReadingProgress = $derived(
		readingProgress.filter(
			(progress) =>
				progress.read_count > 0 ||
				stats?.series_stats?.some((series) => series.series_id === progress.series_id)
		)
	);
	const showEmptyState = $derived(stats !== null && !hasCollection);
</script>

<svelte:head>
	<title>{auth.user ? 'Übersicht – LILLY' : 'LILLY – Heftromane sammeln und tauschen'}</title>
</svelte:head>

{#if !auth.user}
	<Landing />
{:else}
	<div class="member-content dashboard">
		<div class="welcome" data-testid="welcome-header">
			<h1>Hallo, {auth.user.display_name}!</h1>
			<a class="public-action" href={resolve('collection/add')}>
				<img src="/member/plus.svg" alt="" />Heft hinzufügen
			</a>
			<p>
				{#if totals}<strong>
						{totals.total_owned.toLocaleString('de-DE')}
						{totals.total_owned === 1 ? 'Heft' : 'Hefte'} im Regal
					</strong>{/if}
				{#if !readingError && readingProgress.length}{#if totals}&nbsp;·&nbsp;{/if}<strong>
						{readCount.toLocaleString('de-DE')} gelesen
					</strong>{/if}
			</p>
		</div>
		{#if cached}
			<div class="text-sm" style="color: var(--text-secondary);">
				<p role="status">
					{statsFailed ? 'Server nicht erreichbar' : 'Offline'} · Stand:
					{new Date(cached.savedAt).toLocaleString('de-DE')}
				</p>
				{#if statsFailed}
					<button type="button" class="cursor-pointer py-2 underline" onclick={loadStats}>
						Erneut versuchen
					</button>
				{/if}
			</div>
		{/if}

		<div class="highlights">
			<TradeSpotlight trade={activeTrade} match={tradeMatches[0]} online={offline.online} />
			<section
				class="panel progress"
				data-testid={stats?.series_stats?.length ? 'series-progress-section' : undefined}
			>
				<a class="flex items-center justify-between gap-3" href={resolve('collection')}>
					<h2>Meine Sammlung</h2>
					<img class="ink-icon" src="/member/arrow.svg" alt="" />
				</a>
				<SeriesProgress series={stats?.series_stats ?? []} />
				<!-- Empty state or quick links -->
				{#if !totals && (statsFailed || !statsLoading)}
					<div data-testid="stats-error" role="status">
						<p class="text-sm" style="color: var(--text-secondary);">
							Statistiken konnten nicht geladen werden.
						</p>
						<button
							type="button"
							class="mt-2 cursor-pointer px-3 py-2 underline"
							onclick={loadStats}
						>
							Erneut versuchen
						</button>
					</div>
				{:else if showEmptyState}
					<div data-testid="empty-state">
						<p class="text-lg font-medium mb-2" style="color: var(--text-primary);">
							Deine Sammlung ist noch leer
						</p>
						<p class="text-sm" style="color: var(--text-secondary);">
							Beginne damit, Serien und Hefte zu deiner Sammlung hinzuzufügen.
						</p>
					</div>
				{:else if cached}<a class="member-link" href={resolve('collection')}>
						Offline gespeicherte Hefte ansehen
					</a>{:else if statsLoading}<p role="status">Lade Sammlung …</p>{/if}
			</section>
		</div>
		{#if shelf.length}<Shelf entries={shelf} />{/if}
		<nav class="quick" aria-label="Meine Listen" data-testid="quick-links">
			{#if !shelf.length}<a href={resolve('collection')}>Zur Sammlung</a>{/if}
			<a href={resolve('trades/wanted')}>
				<img class="ink-icon" src="/member/heart.svg" alt="" />Wunschliste
			</a>
			<a href={resolve('trades/offers')}>
				<img class="ink-icon" src="/member/exchange.svg" alt="" />Tauschliste
			</a>
			<a href={resolve('explore')} data-testid="explore-quick-link">
				<img class="ink-icon" src="/member/users.svg" alt="" />Sammlungen entdecken
			</a>
		</nav>
		<!-- Stats Cards -->

		<div
			class="grid grid-cols-2 lg:grid-cols-4 gap-4"
			data-testid="stats-row"
			aria-busy={statsLoading}
		>
			<StatsCard label="Gesamte Hefte" value={totals?.total_owned ?? '—'} />

			<StatsCard
				label="Sammlungsfortschritt"
				value={totals?.overall_progress_percent == null
					? '—'
					: `${totals.overall_progress_percent.toFixed(1)}%`}
			/>
			<StatsCard label="Tauschbar" value={totals?.total_duplicate ?? '—'} />
			<StatsCard label="Gesucht" value={totals?.total_wanted ?? '—'} />
		</div>

		{#if readingError || shownReadingProgress.length > 0}
			<section class="glass-elevated rounded-lg p-6" data-testid="reading-progress-section">
				<h2 class="text-lg font-semibold" style="color: var(--text-primary);">Lesefortschritt</h2>
				{#if readingError}
					<p class="mt-2 text-sm" style="color: var(--text-secondary);">
						Der Lesefortschritt konnte nicht geladen werden.
					</p>
				{:else}
					<p class="mb-4 mt-1 text-xs" style="color: var(--text-tertiary);">
						Gelesene von bisher erschienenen Romanen, unabhängig von deiner Sammlung.
					</p>
					{#each shownReadingProgress as progress (progress.series_id)}
						<ReadingProgressBar {...progress} />
					{/each}
				{/if}
			</section>
		{/if}

		<section class="glass-elevated rounded-lg p-6" data-testid="trade-suggestions">
			<div class="mb-3 flex items-center justify-between gap-3">
				<h2 class="text-lg font-semibold" style="color: var(--text-primary);">Tausch-Vorschläge</h2>
				<a href={resolve('trades')} class="link text-sm"> Alle anzeigen </a>
			</div>
			{#if tradeMatches.length === 0}
				<p class="text-sm" style="color: var(--text-tertiary);">
					Noch keine Tausch-Vorschläge verfügbar.
				</p>
			{:else}
				<div class="grid gap-3 sm:grid-cols-3">
					{#each tradeMatches as match (match.id)}
						<a href={resolve('trades')} class="rounded-lg p-3" style="background: var(--glass);">
							<span class="block font-semibold">{match.partner.display_name}</span>
							<span class="block text-xs" style="color: var(--text-secondary);">
								{match.my_offers.length} ↔ {match.partner_offers.length} Hefte · {match.match_score}%
							</span>
						</a>
					{/each}
				</div>
			{/if}
		</section>

		<ReleaseNotes level={2} />

		<!-- Logout -->
		<div class="text-center">
			<button
				onclick={handleLogout}
				class="rounded-lg px-6 py-2.5 text-sm font-medium transition-colors cursor-pointer"
				style="background-color: var(--surface-raised); border: 1px solid var(--glass-border); color: var(--text-secondary);"
				data-testid="logout-button"
			>
				Abmelden
			</button>
		</div>
	</div>
{/if}

<style>
	.dashboard {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1.75rem;
	}
	.welcome {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.375rem 0.75rem;
	}
	.welcome h1 {
		font-size: clamp(2rem, 4vw, 3.125rem);
	}
	.welcome p {
		font-size: 1.125rem;
		color: var(--text-tertiary);
	}
	.welcome strong {
		color: var(--text-primary);
	}
	.welcome a {
		grid-column: 2;
		grid-row: 1/3;
	}
	.highlights {
		display: grid;
		grid-template-columns: minmax(0, 1.63fr) minmax(22rem, 1fr);
		gap: 1.5rem;
	}
	.progress {
		display: flex;
		flex-direction: column;
		justify-content: flex-start;
		gap: 1.75rem;
	}
	.progress h2 {
		font-size: clamp(1.5625rem, 2.1vw, 1.8125rem);
	}
	.quick {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1.5rem;
	}
	.quick a {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 600;
		min-height: 44px;
	}
	.dashboard a:hover {
		text-decoration: underline;
	}
	@media (width<59rem) {
		.highlights {
			grid-template-columns: minmax(0, 1fr);
			gap: 1.125rem;
		}
	}
	@media (width<42rem) {
		.dashboard {
			gap: 1.125rem;
		}
		.welcome a {
			grid-row: 1;
			padding: 0.6rem 0.75rem;
			font-size: 0.9375rem;
			min-height: 2.875rem;
			gap: 0.4rem;
		}
		.welcome p {
			grid-column: 1/-1;
			font-size: 1rem;
			margin-top: 0.375rem;
		}
		.welcome h1 {
			font-size: 1.875rem;
		}
	}
	@media (width<24rem) {
		.welcome {
			grid-template-columns: 1fr;
		}
		.welcome a {
			grid-column: 1;
			grid-row: 3;
			margin-top: 0.5rem;
		}
	}
</style>
