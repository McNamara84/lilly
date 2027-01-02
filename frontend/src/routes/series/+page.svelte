<script lang="ts">
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { featureFor, seriesPreviews } from '#lib/components/public/featured.svelte.js';
	import SeriesTile from '#lib/components/public/SeriesTile.svelte';
	import AlphaScope from '#lib/components/public/AlphaScope.svelte';
	import AlphaBadge from '#lib/components/public/AlphaBadge.svelte';
	import { fetchSeries, type Series } from '#lib/api/series.js';
	import { seriesStatusLabel } from '#lib/collection/series-status.js';
	import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { resolve } from '$app/paths';

	const auth = getAuthState();
	let seriesList = $state<Series[]>([]);
	const previews = seriesPreviews(() => (auth.isAuthenticated ? [] : seriesList));
	let loading = $state(true);
	let error = $state<string | null>(null);

	async function loadSeries() {
		loading = true;
		try {
			seriesList = await fetchSeries();
		} catch (e) {
			error = errorMessage(e, 'Die Serien konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		loadSeries();
	});
</script>

<svelte:head>
	<title>Serien – LILLY</title>
</svelte:head>

<div
	class={auth.isAuthenticated
		? 'min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8'
		: 'public-wrap public-page'}
>
	<ExploreNavigation />
	{#if !auth.isAuthenticated}
		<AlphaBadge />
		<h1 class="mt-3" data-testid="series-title">Serien entdecken</h1>
		<div class="guest-intro"><AlphaScope /></div>
	{:else}
		<h1
			class="text-2xl font-bold mb-6"
			style="color: var(--text-primary);"
			data-testid="series-title"
		>
			Serien
		</h1>
	{/if}

	{#if loading}
		<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Serien...</p>
	{:else if error}
		<div class="notice-error p-4 rounded-lg mb-4" role="alert" data-testid="error-message">
			{error}
		</div>
	{:else if seriesList.length === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			Noch keine Serien verfügbar.
		</p>
	{:else}
		<div
			class={auth.isAuthenticated
				? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6'
				: 'catalogue'}
			data-testid="series-grid"
		>
			{#each seriesList as series (series.id)}
				{#if !auth.isAuthenticated}
					{const feature = $derived(featureFor(series.name))}
					{const preview = $derived(feature ? previews[feature.name] : undefined)}
					<SeriesTile {series} {preview}>
						<div class="facts">
							{#if series.frequency}<strong>Erscheint {series.frequency}</strong>{/if}
							{#if series.publisher}<span>{series.publisher}</span>{/if}
						</div>
						<div class="facts secondary">
							{#if feature}
								<span class="flex items-center gap-2">
									<img class="ink-icon" src="/public/catalog.svg" alt="" />Hauptserie
								</span>
							{/if}
							{#if preview?.first?.published_at}<span>
									seit {preview.first?.published_at?.slice(0, 4)}
								</span>{/if}
							{#if series.total_issues}<span>{series.total_issues} Hefte</span>{/if}
							<span data-testid="series-status">
								{seriesStatusLabel(series.status) ?? 'Status unbekannt'}
							</span>
						</div>
					</SeriesTile>
				{:else}
					<a
						href={resolve(`series/${series.slug}`)}
						class="glass-elevated rounded-lg p-6 block transition-transform hover:scale-[1.02]"
						data-testid="series-card"
					>
						<h2 class="text-lg font-semibold mb-2" style="color: var(--text-primary);">
							{series.name}
						</h2>
						<div class="flex flex-wrap gap-2 mb-3">
							{#if series.genre}
								<span
									class="text-xs px-2 py-0.5 rounded"
									style="background-color: var(--color-brand-100); color: var(--color-brand-700);"
								>
									{series.genre}
								</span>
							{/if}
							<span
								class="text-xs px-2 py-0.5 rounded"
								style="background-color: var(--surface-raised); color: var(--text-secondary);"
								data-testid="series-status"
							>
								{seriesStatusLabel(series.status) ?? 'Status unbekannt'}
							</span>
						</div>
						{#if series.publisher}
							<p class="text-sm" style="color: var(--text-secondary);">
								{series.publisher}
							</p>
						{/if}
						{#if series.frequency}
							<p class="text-sm" style="color: var(--text-secondary);">
								Erscheint {series.frequency}
							</p>
						{/if}
						{#if series.total_issues}
							<p class="text-sm mt-1" style="color: var(--text-tertiary);">
								{series.total_issues} Hefte
							</p>
						{/if}
					</a>
				{/if}{/each}
		</div>
	{/if}
	{#if !auth.isAuthenticated}
		<div class="invitation">
			<div>
				<h2>Sammle mit LILLY</h2>
				<p>
					Du kannst im Katalog ohne Konto stöbern. Zum Sammeln und Tauschen brauchst du ein Konto.
				</p>
			</div>
			<a href={resolve('register')} class="public-action">
				Alpha ausprobieren <img src="/public/arrow.svg" alt="" />
			</a>
		</div>
	{/if}
</div>

<style>
	.catalogue {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1.5rem;
	}
	.facts {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.375rem 1rem;
		margin-top: 1rem;
		font-size: 1.0625rem;
	}
	.facts:not(.secondary) {
		justify-content: space-between;
	}
	.secondary {
		padding-top: 0.875rem;
		border-top: 1px solid var(--glass-border);
		color: var(--text-secondary);
	}
	.invitation {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-top: 2.75rem;
		padding: clamp(1.25rem, 3vw, 2rem);
		background: var(--surface-overlay);
		border-radius: 0.75rem;
	}
	.invitation p {
		max-width: 42rem;
		margin-top: 0.5rem;
	}
	@media (width < 54rem) {
		.catalogue {
			grid-template-columns: 1fr;
			gap: 2rem;
		}
		.facts {
			font-size: 1rem;
		}
		.invitation a {
			width: 100%;
		}
	}
</style>
