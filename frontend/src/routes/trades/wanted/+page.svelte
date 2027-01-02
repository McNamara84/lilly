<script lang="ts">
	import TradeNavigation from '#lib/components/trade/TradeNavigation.svelte';
	import ListedIssue from '#lib/components/trade/ListedIssue.svelte';
	import { numberedEditionLabel } from '#lib/collection/editions.js';
	import { resolve } from '$app/paths';
	import { errorMessage } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import ListSharePanel from '#lib/components/trade/ListSharePanel.svelte';
	import { deleteWantedEntry, fetchWantedEntries, type WantedEntry } from '#lib/api/trades.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	let entries = $state<WantedEntry[]>([]);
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
			entries = (await fetchWantedEntries({ per_page: 100 })).data;
		} catch (cause) {
			error = errorMessage(cause, 'Die Wunschliste konnte nicht geladen werden.');
		} finally {
			loading = false;
		}
	}

	async function remove(entry: WantedEntry) {
		try {
			await deleteWantedEntry(entry.entry_id);
			entries = entries.filter((item) => item.entry_id !== entry.entry_id);
		} catch (cause) {
			error = errorMessage(cause, 'Der Wunsch konnte nicht entfernt werden.');
		}
	}
</script>

<svelte:head><title>Wunschliste – LILLY</title></svelte:head>
<div class="member-content">
	<header class="member-title">
		<h1>Wunschliste</h1>
		<TradeNavigation active="wanted" />
	</header>
	<p class="mb-5">Sobald du ein gesuchtes Heft ins Regal stellst, verschwindet es von der Liste.</p>
	{#if auth.isAuthenticated}<ListSharePanel list="wanted" />{/if}
	{#if error}<p role="alert" style="color: var(--color-error-foreground);">{error}</p>{/if}
	{#if loading}
		<p>Wird geladen …</p>
	{:else if entries.length === 0}
		<p class="glass-elevated rounded-xl p-8 text-center">Deine Wunschliste ist leer.</p>
	{:else}
		<div class="grid gap-4">
			{#each entries as entry (entry.entry_id)}
				<ListedIssue item={entry}>
					{#if numberedEditionLabel(entry, 'wanted')}
						<p class="mt-1 text-xs" style="color: var(--text-secondary);">
							{numberedEditionLabel(entry, 'wanted')}
						</p>
					{/if}
					<button
						type="button"
						onclick={() => remove(entry)}
						class="mt-3 cursor-pointer text-sm underline"
						style="color: var(--color-error-foreground);"
					>
						Entfernen
					</button>
				</ListedIssue>
			{/each}
		</div>
	{/if}
	<a class="public-action mt-6" href={resolve('trades/wanted/add')}>
		<img src="/member/plus.svg" alt="" />Wünsche hinzufügen
	</a>
</div>
