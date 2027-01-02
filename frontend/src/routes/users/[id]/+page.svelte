<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		fetchPublicCollectionStats,
		fetchPublicProfile,
		type PublicProfile
	} from '#lib/api/profile.js';
	import type { CollectionStats } from '#lib/api/collection.js';
	import SeriesProgressBar from '#lib/components/collection/SeriesProgressBar.svelte';
	import RatingSummary from '#lib/components/trade/RatingSummary.svelte';
	import { initials } from '#lib/community/initials.js';
	import { errorMessage, isNotFound } from '#lib/errors/index.js';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { isPossibleId } from '#lib/utils/route-id.js';

	let profile = $state<PublicProfile | null>(null);
	let stats = $state<CollectionStats | null>(null);
	let loading = $state(true);
	let notFound = $state(false);
	let error = $state<string | null>(null);
	let collectionPrivate = $state(false);
	let statsError = $state<string | null>(null);

	const userId = $derived(Number(page.params.id));

	$effect(() => {
		void userId;
		void loadProfile();
	});

	async function loadProfile() {
		loading = true;
		notFound = false;
		error = null;
		collectionPrivate = false;
		statsError = null;
		profile = null;
		stats = null;
		if (!isPossibleId(userId)) {
			notFound = true;
			loading = false;
			return;
		}
		try {
			profile = await fetchPublicProfile(userId);
			try {
				stats = await fetchPublicCollectionStats(userId);
			} catch (cause) {
				if (isNotFound(cause)) {
					collectionPrivate = true;
				} else {
					statsError = errorMessage(cause, 'Die Sammlungsstatistik konnte nicht geladen werden.');
				}
			}
		} catch (cause) {
			if (isNotFound(cause)) notFound = true;
			else error = errorMessage(cause, 'Das Profil konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head>
	<title>
		{profile?.display_name ?? (notFound ? 'Profil nicht gefunden' : 'Sammlerprofil')} – LILLY
	</title>
</svelte:head>

<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
	<div class="public-profile mx-auto max-w-4xl">
		<a href={resolve('explore')} class="guest-only public-link mb-4">
			<img class="ink-icon" src="/public/back.svg" alt="" />Alle Sammlungen
		</a>
		{#if loading}
			<p data-testid="public-profile-loading">Profil wird geladen …</p>
		{:else if notFound}
			<PageNotice
				heading="Profil nicht gefunden"
				text="Dieses Profil existiert nicht oder ist privat."
				testid="private-profile"
			/>
		{:else if error}
			<PageNotice
				heading="Da ist etwas schiefgegangen"
				text={error}
				onretry={loadProfile}
				testid="error-message"
			/>
		{:else if profile}
			<header
				class="profile-heading glass-elevated mb-6 flex items-center gap-5 rounded-lg p-6"
				data-testid="public-profile"
			>
				<div
					class="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full text-xl font-bold"
					style="background: var(--surface-raised);"
					data-testid="public-profile-avatar"
				>
					{#if profile.avatar_url}
						<img
							src={profile.avatar_url}
							alt={`Avatar von ${profile.display_name}`}
							class="h-full w-full object-cover"
						/>
					{:else}
						<span aria-hidden="true">{initials(profile.display_name)}</span>
						<span class="sr-only">Kein öffentlicher Avatar</span>
					{/if}
				</div>
				<div>
					<p class="kicker guest-only mb-2">Sammlerprofil</p>
					<h1 class="text-2xl font-bold">{profile.display_name}</h1>
					{#if profile.location}<p class="mt-1">{profile.location}</p>{/if}
					<p class="mt-1 text-sm" style="color: var(--text-tertiary);">
						Mitglied seit {parseApiTimestamp(profile.created_at).toLocaleDateString('de-DE')}
					</p>
					<div class="mt-1"><RatingSummary summary={profile.rating_summary} /></div>
				</div>
			</header>

			{#if stats}
				<section class="glass-elevated rounded-lg p-6" aria-labelledby="public-stats-heading">
					<div class="mb-4 flex items-center justify-between gap-3">
						<h2 id="public-stats-heading" class="text-lg font-semibold">Sammlung</h2>

						<a href={resolve(`users/${profile.id}/collection`)} class="link text-sm">
							Sammlung öffnen
						</a>
					</div>
					<div
						class="mb-6 rounded-lg p-4"
						style="background: var(--surface-raised);"
						data-testid="public-physical-total"
					>
						<strong class="text-2xl">{stats.total_physical_owned}</strong>
						<span class="ml-2">
							{stats.total_physical_owned === 1 ? 'physisches Heft' : 'physische Hefte'}
						</span>
						<p class="mt-1 text-xs" style="color: var(--text-tertiary);">
							{stats.total_owned} unterschiedliche {stats.total_owned === 1
								? 'Ausgabe'
								: 'Ausgaben'}; Doppelexemplare zählen nur in der physischen Gesamtzahl mehrfach.
						</p>
					</div>
					{#each stats.series_stats as series (series.series_id)}
						<SeriesProgressBar
							series_name={series.series_name}
							owned_count={series.owned_count}
							total_count={series.total_in_series}
							progress_percent={series.progress_percent}
							duplicate_count={series.duplicate_count}
							editions={series.editions}
							unknown_edition_copies={series.unknown_edition_copies}
						/>
					{/each}
					{#if stats.series_stats.length === 0}
						<p class="text-sm" style="color: var(--text-tertiary);">
							Diese öffentliche Sammlung ist noch leer.
						</p>
					{/if}
				</section>
			{:else if collectionPrivate}
				<p class="text-sm" style="color: var(--text-tertiary);">Die Sammlung ist privat.</p>
			{:else if statsError}
				<p role="alert" style="color: var(--color-error-foreground);">{statsError}</p>
			{/if}
		{/if}
	</div>
</div>
