<script lang="ts">
	import { fetchTrade, type Trade } from '#lib/api/trades.js';
	import { issueNumberLabel } from '#lib/collection/editions.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	import MemberAvatar from '#lib/components/community/MemberAvatar.svelte';
	import { resolve } from '$app/paths';
	import { errorMessage } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { fetchMessageThreads, type MessageThreadSummary } from '#lib/api/messages.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	let threads = $state<MessageThreadSummary[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let loaded = false;
	let latest = $state.raw<Trade>();
	const first = $derived(threads[0]);
	const cover = $derived(latest?.partner_offers[0] ?? latest?.my_offers[0]);

	// Only the latest conversation needs a cover. Never load a trade per row.
	$effect(() => {
		if (!first || !auth.isAuthenticated) return;
		const controller = new AbortController();
		void fetchTrade(first.trade_id, controller.signal)
			.then((result) => {
				if (!controller.signal.aborted && result.thread_id === first.id) latest = result;
			})
			.catch(() => {
				/* The inbox also works with text previews only. */
			});
		return () => controller.abort();
	});

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) requireSignIn();
		else if (auth.isAuthenticated && !loaded) {
			loaded = true;
			void load();
		}
	});

	async function load() {
		try {
			threads = (await fetchMessageThreads({ per_page: 100 })).data;
		} catch (cause) {
			error = errorMessage(cause, 'Die Nachrichten konnten nicht geladen werden.');
		} finally {
			loading = false;
		}
	}
</script>

<svelte:head><title>Nachrichten – LILLY</title></svelte:head>
<div class="member-content">
	<h1 class="text-2xl font-bold">Nachrichten</h1>
	<p class="mt-1 text-sm" style="color: var(--text-secondary);">
		Unterhaltungen zu deinen Tauschen.
	</p>
	{#if error}<p class="mt-5" role="alert" style="color: var(--color-error-foreground);">
			{error}
		</p>{/if}
	{#if loading}
		<p class="mt-6">Nachrichten werden geladen …</p>
	{:else if threads.length === 0}
		<div class="glass-elevated mt-6 rounded-xl p-8 text-center">Noch keine Unterhaltungen.</div>
	{:else}
		<div class="inbox mt-6">
			<div class="space-y-4 min-w-0" data-testid="message-thread-list">
				{#each threads as thread, index (thread.id)}
					<a href={resolve(`messages/${thread.id}`)} class="panel block">
						<div class="flex items-center gap-3">
							<MemberAvatar name={thread.partner.display_name} src={thread.partner.avatar_path} />
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<h2 class="truncate font-semibold">{thread.partner.display_name}</h2>
									{#if thread.unread_count > 0}
										<span
											class="rounded-full px-2 py-0.5 text-xs font-bold"
											style="background: var(--color-brand-500); color: #000;"
										>
											{thread.unread_count}
										</span>
									{/if}
								</div>
								{#if thread.partner.location}
									<p class="mt-1 flex gap-1 items-center text-sm">
										<img class="ink-icon" src="/member/pin.svg" alt="" />{thread.partner.location}
									</p>
								{/if}
							</div>
							<span class="text-xs" style="color: var(--text-tertiary);">
								{parseApiTimestamp(thread.last_message_at ?? thread.updated_at).toLocaleDateString(
									'de-DE'
								)}
							</span>
						</div>
						<div class="pt-4 mt-4 flex gap-4 items-center border-t border-[var(--glass-border)]">
							{#if index === 0 && cover}
								<div aria-hidden="true">
									<IssueCover
										src={cover.cover_local_path}
										cover_edition={cover.cover_edition}
										issue_number={cover.issue_number}
										issue_number_end={cover.issue_number_end}
										title={cover.title}
										class="w-20 aspect-[2/3] rounded shadow-md"
									/>
								</div>
							{/if}
							<div class="min-w-0 flex-1">
								{#if index === 0 && latest}
									<p class="tagline mb-2">
										{[...latest.my_offers, ...latest.partner_offers]
											.map(
												(item) =>
													(featureFor(item.series_name)?.name ?? item.series_name) +
													' ' +
													issueNumberLabel(item)
											)
											.join(' · ')}
									</p>
								{/if}
								<p class="line-clamp-2 text-sm" style="color:var(--text-secondary)">
									{thread.last_message ?? 'Noch keine Nachricht'}
								</p>
							</div>
						</div>
						<span class={index === 0 ? 'public-action mt-4' : 'member-link mt-2'}>
							Gespräch öffnen<img
								src={index === 0 ? '/public/arrow-small.svg' : '/member/arrow.svg'}
								alt=""
							/>
						</span>
					</a>
				{/each}
			</div>
			<aside>
				<span class="member-badge">
					{first.trade_status === 'proposed'
						? 'Vorgeschlagen'
						: first.trade_status === 'accepted'
							? 'Vereinbart'
							: first.trade_status === 'completed'
								? 'Abgeschlossen'
								: 'Abgebrochen'}
				</span>
				<h2 class="my-3">Tausch mit {first.partner.display_name}</h2>
				<p>Hier findest du die Vereinbarung zum letzten Gespräch.</p>
				<a href={resolve(`trades/${first.trade_id}`)} class="member-link mt-2">
					Tausch ansehen<img class="ink-icon" src="/member/arrow.svg" alt="" />
				</a>
			</aside>
		</div>
	{/if}
</div>

<style>
	.inbox {
		display: grid;
		grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr);
		align-items: start;
		gap: 1.75rem;
	}
	aside {
		padding: 1.5rem;
		background: var(--surface-raised);
		border-radius: 0.875rem;
		border: 1px solid var(--glass-border);
	}
	@media (width<54rem) {
		.inbox {
			grid-template-columns: minmax(0, 1fr);
			gap: 1rem;
		}
	}
	@media (width<30rem) {
		.panel > div:first-child {
			flex-wrap: wrap;
		}
		.panel > div:first-child > span:last-child {
			width: 100%;
		}
	}
</style>
