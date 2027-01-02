<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import MessageThread from '#lib/components/messages/MessageThread.svelte';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { isPossibleId } from '#lib/utils/route-id.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';
	import { fetchTrade, type Trade } from '#lib/api/trades.js';
	import TradePair from '#lib/components/trade/TradePair.svelte';
	import MemberAvatar from '#lib/components/community/MemberAvatar.svelte';
	const auth = getAuthState();
	const threadId = $derived(Number(page.params.id));
	let linked = $state<{ threadId: number; tradeId: number }>();
	let loadedTrade = $state.raw<Trade>();
	const trade = $derived(
		auth.isAuthenticated && loadedTrade?.thread_id === threadId ? loadedTrade : undefined
	);

	$effect(() => {
		const id = linked?.tradeId;
		if (!auth.isAuthenticated || !id || linked?.threadId !== threadId) return;
		const controller = new AbortController();
		void fetchTrade(id, controller.signal)
			.then((result) => {
				if (!controller.signal.aborted) loadedTrade = result;
			})
			.catch(() => {
				/* The conversation is usable without a preview. */
			});
		return () => controller.abort();
	});

	let missingId = $state<number | null>(null);
	const notFound = $derived(!isPossibleId(threadId) || missingId === threadId);
	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) requireSignIn();
	});
</script>

<svelte:head>
	<title>{notFound ? 'Unterhaltung nicht gefunden' : 'Unterhaltung'} – LILLY</title>
</svelte:head>
<div class="member-content">
	<a href={resolve('messages')} class="link text-sm">← Zurück zu Nachrichten</a>

	{#if auth.isAuthenticated && notFound}
		<div class="mt-6">
			<PageNotice
				heading="Unterhaltung nicht gefunden"
				text="Diese Unterhaltung gibt es nicht, oder du bist nicht daran beteiligt."
				testid="thread-not-found"
			/>
		</div>
	{:else}
		<div class={['conversation', { paired: trade }]}>
			<div>
				{#if trade}
					<div class="flex items-center gap-3 mb-5">
						<MemberAvatar name={trade.partner.display_name} src={trade.partner.avatar_path} />
						<div>
							<h1>{trade.partner.display_name}</h1>
							{#if trade.partner.location}<p class="flex items-center gap-1">
									<img src="/member/pin.svg" class="ink-icon" alt="" />{trade.partner.location}
								</p>{/if}
						</div>
					</div>
				{:else}
					<h1 class="mb-5">Unterhaltung</h1>
				{/if}
				{#if auth.isLoading}
					<p data-testid="message-auth-loading">Anmeldung wird geprüft …</p>
				{:else if auth.isAuthenticated}
					<!-- Another thread must not take over what was typed for this one. -->
					{#key threadId}
						<MessageThread
							{threadId}
							onmissing={(id) => (missingId = id)}
							ontrade={(tradeId, currentId) => {
								if (currentId === threadId) linked = { threadId: currentId, tradeId };
							}}
						/>
					{/key}
				{/if}
			</div>
			{#if trade}
				<aside class="panel">
					<h2 class="tagline mb-4">Euer Tausch</h2>
					<TradePair {trade} compact />
					<a class="public-action outline-action w-full mt-4" href={resolve(`trades/${trade.id}`)}>
						Tausch ansehen <img class="ink-icon" src="/member/arrow.svg" alt="" />
					</a>
				</aside>
			{:else if linked?.threadId === threadId && linked.tradeId}
				<a class="member-link" href={resolve(`trades/${linked.tradeId}`)}>Tausch ansehen</a>
			{/if}
		</div>
	{/if}
</div>

<style>
	.conversation {
		display: grid;
		align-items: start;
		gap: 1.75rem;
		margin-top: 1.5rem;
		grid-template-columns: minmax(0, 1fr);
	}
	@media (width>=55rem) {
		.paired {
			grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr);
		}
	}
</style>
