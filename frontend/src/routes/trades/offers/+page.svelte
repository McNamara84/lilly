<script lang="ts">
	import TradeNavigation from '#lib/components/trade/TradeNavigation.svelte';
	import ListedIssue from '#lib/components/trade/ListedIssue.svelte';
	import { numberedEditionLabel } from '#lib/collection/editions.js';
	import { resolve } from '$app/paths';
	import { errorMessage } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { updateCollectionEntry } from '#lib/api/collection.js';
	import ListSharePanel from '#lib/components/trade/ListSharePanel.svelte';
	import { fetchTradeOffers, type TradeOffer } from '#lib/api/trades.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	let offers = $state<TradeOffer[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let loaded = false;

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) requireSignIn();
		else if (auth.isAuthenticated && !loaded) {
			loaded = true;
			void load();
		}
	});

	async function load() {
		try {
			offers = (await fetchTradeOffers({ per_page: 100 })).data;
		} catch (cause) {
			error = errorMessage(cause, 'Die Tauschangebote konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function deactivate(offer: TradeOffer) {
		try {
			await updateCollectionEntry(offer.entry_id, { status: 'owned' });
			offers = offers.filter((item) => item.entry_id !== offer.entry_id);
		} catch (cause) {
			error = errorMessage(cause, 'Das Angebot konnte nicht entfernt werden.');
		}
	}
</script>

<svelte:head><title>Tauschbare Hefte – LILLY</title></svelte:head>
<div class="member-content">
	<header class="member-title">
		<h1>Tauschliste</h1>
		<TradeNavigation active="offers" />
	</header>
	<p class="mb-5">Diese doppelten Hefte bietest du anderen Mitgliedern zum Tausch an.</p>
	{#if auth.isAuthenticated}<ListSharePanel list="trade" />{/if}
	{#if error}<p role="alert" style="color: var(--color-error-foreground);">{error}</p>{/if}
	{#if loading}
		<p>Wird geladen …</p>
	{:else if offers.length === 0}
		<p class="glass-elevated rounded-xl p-8 text-center">Noch keine Tauschangebote.</p>
	{:else}
		<div class="grid gap-4">
			{#each offers as offer (offer.entry_id)}
				<ListedIssue item={offer}>
					<p class="mt-1 text-sm">Zustand {offer.condition_grade}</p>
					<p class="mt-1 text-xs" style="color: var(--text-secondary);">
						{[numberedEditionLabel(offer, 'duplicate'), `Exemplar ${offer.copy_number}`]
							.filter(Boolean)
							.join(' · ')}
					</p>
					<button
						type="button"
						onclick={() => deactivate(offer)}
						class="mt-3 cursor-pointer text-sm underline"
						style="color: var(--color-error-foreground);"
					>
						Nicht mehr tauschbar
					</button>
				</ListedIssue>
			{/each}
		</div>
	{/if}
	<a class="public-action mt-6" href={resolve('collection?status=duplicate')}>
		Doppelte Hefte ansehen
	</a>
</div>
