<script lang="ts">
	import Landing from '#lib/components/public/Landing.svelte';
	import { getAuthState, performLogout } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { fetchCollectionStats, type CollectionStats } from '#lib/api/collection.js';
	import { fetchReadingProgress, type SeriesReadingProgress } from '#lib/api/reading.js';
	import ReleaseNotes from '#lib/components/changelog/ReleaseNotes.svelte';
	import StatsCard from '#lib/components/stats/StatsCard.svelte';
	import ReadingProgressBar from '#lib/components/collection/ReadingProgressBar.svelte';
	import SeriesProgressBar from '#lib/components/collection/SeriesProgressBar.svelte';
	import { fetchMatches, type TradeMatch } from '#lib/api/trades.js';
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
	let tradeMatches = $state<TradeMatch[]>([]);
	let readingProgress = $state.raw<SeriesReadingProgress[]>([]);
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
		if (auth.isAuthenticated) {
			loadTradeMatches();
			loadReadingProgress();
		}
	});

	$effect(() => {
		// Fetch fresh figures after pending changes have synchronised on reconnect.
		if (auth.user && !offline.syncing) void loadStats();
		return () => {
			statsRequest++;
		};
	});

	async function loadTradeMatches() {
		try {
			tradeMatches = (await fetchMatches({ per_page: 3 })).data;
		} catch {
			tradeMatches = [];
		}
	}

	async function loadReadingProgress() {
		readingError = false;
		try {
			readingProgress = await fetchReadingProgress();
		} catch {
			readingError = true;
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
	<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
		<!-- Welcome Header -->
		<div class="mb-8" data-testid="welcome-header">
			<h1 class="text-2xl font-bold" style="color: var(--text-primary);">
				Willkommen zurück, {auth.user.display_name}!
			</h1>
			<p class="text-sm mt-1" style="color: var(--text-secondary);">
				{new Date().toLocaleDateString('de-DE', {
					weekday: 'long',
					day: 'numeric',
					month: 'long',
					year: 'numeric'
				})}
			</p>
		</div>

		<!-- Stats Cards -->

		<div
			class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8"
			data-testid="stats-row"
			aria-busy={statsLoading}
		>
			<StatsCard label="Gesamte Hefte" value={totals?.total_owned ?? '—'} icon="📚" />

			<StatsCard
				label="Sammlungsfortschritt"
				value={totals?.overall_progress_percent == null
					? '—'
					: `${totals.overall_progress_percent.toFixed(1)}%`}
				icon="📈"
			/>
			<StatsCard label="Tauschbar" value={totals?.total_duplicate ?? '—'} icon="🔄" />
			<StatsCard label="Gesucht" value={totals?.total_wanted ?? '—'} icon="🔍" />
		</div>

		{#if cached}
			<div class="-mt-6 mb-8 text-sm" style="color: var(--text-secondary);">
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

		<!-- Series progress bars -->
		{#if stats?.series_stats && stats.series_stats.length > 0}
			<section class="glass-elevated rounded-lg p-6 mb-8" data-testid="series-progress-section">
				<h2 class="text-lg font-semibold mb-4" style="color: var(--text-primary);">
					Serien-Fortschritt
				</h2>
				{#each stats.series_stats as s (s.series_id)}
					<SeriesProgressBar
						series_name={s.series_name}
						owned_count={s.owned_count}
						total_count={s.total_in_series}
						progress_percent={s.progress_percent}
						duplicate_count={s.duplicate_count}
						editions={s.editions}
						unknown_edition_copies={s.unknown_edition_copies}
					/>
				{/each}
			</section>
		{/if}

		{#if readingError || shownReadingProgress.length > 0}
			<section class="glass-elevated rounded-lg p-6 mb-8" data-testid="reading-progress-section">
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

		<!-- Empty state or quick links -->
		{#if !totals && (statsFailed || !statsLoading)}
			<div
				class="glass-elevated p-8 rounded-lg text-center"
				data-testid="stats-error"
				role="status"
			>
				<p class="text-sm" style="color: var(--text-secondary);">
					Statistiken konnten nicht geladen werden.
				</p>
				<button type="button" class="mt-2 cursor-pointer px-3 py-2 underline" onclick={loadStats}>
					Erneut versuchen
				</button>
			</div>
		{:else if showEmptyState}
			<div class="glass-elevated p-8 rounded-lg text-center" data-testid="empty-state">
				<p class="text-lg font-medium mb-2" style="color: var(--text-primary);">
					Deine Sammlung ist noch leer
				</p>
				<p class="text-sm" style="color: var(--text-secondary);">
					Beginne damit, Serien und Hefte zu deiner Sammlung hinzuzufügen.
				</p>
			</div>
		{/if}

		<!-- Quick links -->
		<div class="flex flex-wrap gap-3 mt-6 mb-8" data-testid="quick-links">
			<a
				href={resolve('collection')}
				class="rounded-lg px-4 py-2.5 text-sm font-semibold"
				style="background: var(--color-brand-500); color: #000;"
			>
				Zur Sammlung
			</a>
			<a
				href={resolve('collection/add')}
				class="rounded-lg px-4 py-2.5 text-sm font-semibold"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
			>
				Hefte hinzufügen
			</a>
			<a
				href={resolve('explore')}
				class="rounded-lg px-4 py-2.5 text-sm font-semibold"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				data-testid="explore-quick-link"
			>
				Sammlungen entdecken
			</a>
		</div>

		<section class="glass-elevated mb-6 rounded-lg p-6" data-testid="trade-suggestions">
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

		<!-- Activity timeline placeholder -->
		<section class="glass-elevated rounded-lg p-6 mb-6" data-testid="activity-placeholder">
			<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
				Letzte Aktivitäten
			</h2>
			<p class="text-sm" style="color: var(--text-tertiary);">Noch keine Aktivitäten vorhanden.</p>
		</section>

		<ReleaseNotes level={2} />

		<!-- Logout -->
		<div class="mt-8 text-center">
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
