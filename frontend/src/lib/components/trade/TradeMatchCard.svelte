<script lang="ts">
	import {
		coverEditionNote,
		issueNumberLabel,
		numberedEditionLabel
	} from '#lib/collection/editions.js';
	import { resolve } from '$app/paths';
	import {
		createTradeProposal,
		type MatchIssue,
		type Trade,
		type TradeMatch
	} from '#lib/api/trades.js';
	import { errorMessage } from '#lib/errors/index.js';
	import RatingSummary from './RatingSummary.svelte';

	let {
		match,
		onproposed
	}: {
		match: TradeMatch;
		onproposed?: (trade: Trade) => void;
	} = $props();

	let offered = $state<number[]>([]);
	let requested = $state<number[]>([]);
	let submitting = $state(false);
	let error = $state<string | null>(null);

	$effect(() => {
		offered = match.my_offers.map((item) => item.entry_id);
		requested = match.partner_offers.map((item) => item.entry_id);
	});

	function toggle(values: number[], entryId: number): number[] {
		return values.includes(entryId) ? values.filter((id) => id !== entryId) : [...values, entryId];
	}

	function describe(item: MatchIssue): string {
		return [
			item.title,
			item.condition_grade,
			numberedEditionLabel(item, 'duplicate'),
			item.cover_local_path ? coverEditionNote(item.cover_edition) : null
		]
			.filter(Boolean)
			.join(' · ');
	}

	async function propose() {
		if (offered.length === 0 || requested.length === 0 || submitting) return;
		submitting = true;
		error = null;
		try {
			const trade = await createTradeProposal(match.id, offered, requested);
			onproposed?.(trade);
		} catch (cause) {
			error = errorMessage(cause, 'Der Tauschvorschlag konnte nicht erstellt werden.');
		} finally {
			submitting = false;
		}
	}
</script>

{#snippet details(item: MatchIssue)}
	<a
		href={resolve(`issues/${item.issue_id}`)}
		class="link shrink-0 py-1 text-xs"
		aria-label="Details zu Heft #{issueNumberLabel(item)}: {item.title}"
	>
		Details
	</a>
{/snippet}

<article class="glass-elevated rounded-xl p-5" data-testid="trade-match-card">
	<header class="mb-4 flex items-center justify-between gap-3">
		<div class="flex min-w-0 items-center gap-3">
			{#if match.partner.avatar_path}
				<img src={match.partner.avatar_path} alt="" class="h-10 w-10 rounded-full object-cover" />
			{:else}
				<div
					class="flex h-10 w-10 items-center justify-center rounded-full font-bold"
					style="background: var(--surface-raised);"
					aria-hidden="true"
				>
					{match.partner.display_name.slice(0, 1).toUpperCase()}
				</div>
			{/if}
			<div class="min-w-0">
				<h2 class="truncate font-semibold">{match.partner.display_name}</h2>
				{#if match.partner.location}
					<p class="truncate text-xs" style="color: var(--text-secondary);">
						{match.partner.location}
					</p>
				{/if}
				<RatingSummary summary={match.partner_rating_summary} />
			</div>
		</div>
		<div
			class="flex h-14 w-14 whitespace-nowrap flex-shrink-0 items-center justify-center rounded-full text-sm font-bold"
			style="border: 3px solid var(--color-brand-500);"
			aria-label="Match-Score {match.match_score} Prozent"
		>
			{match.match_score}%
		</div>
	</header>

	<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
		<section aria-label="Du bietest im Tausch mit {match.partner.display_name}">
			<h3 class="mb-2 text-sm font-semibold">Du bietest</h3>
			<div class="space-y-2">
				{#each match.my_offers as item (item.entry_id)}
					<div
						class="flex items-center gap-2 rounded-lg p-2"
						style="background: var(--surface-raised);"
					>
						<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
							<input
								type="checkbox"
								checked={offered.includes(item.entry_id)}
								onchange={() => (offered = toggle(offered, item.entry_id))}
							/>
							{#if item.cover_local_path}
								<img
									src={item.cover_local_path}
									alt=""
									class="h-24 w-16 rounded object-cover shadow-md"
								/>
							{/if}
							<span class="min-w-0 text-sm">
								<span class="block truncate">{item.series_name} #{issueNumberLabel(item)}</span>
								<span class="block text-xs" style="color: var(--text-secondary);">
									{describe(item)}
								</span>
							</span>
						</label>
						{@render details(item)}
					</div>
				{/each}
			</div>
		</section>

		<section aria-label="Du erhältst im Tausch mit {match.partner.display_name}">
			<h3 class="mb-2 text-sm font-semibold">Du erhältst</h3>
			<div class="space-y-2">
				{#each match.partner_offers as item (item.entry_id)}
					<div
						class="flex items-center gap-2 rounded-lg p-2"
						style="background: var(--surface-raised);"
					>
						<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
							<input
								type="checkbox"
								checked={requested.includes(item.entry_id)}
								onchange={() => (requested = toggle(requested, item.entry_id))}
							/>
							{#if item.cover_local_path}
								<img
									src={item.cover_local_path}
									alt=""
									class="h-24 w-16 rounded object-cover shadow-md"
								/>
							{/if}
							<span class="min-w-0 text-sm">
								<span class="block truncate">{item.series_name} #{issueNumberLabel(item)}</span>
								<span class="block text-xs" style="color: var(--text-secondary);">
									{describe(item)}
								</span>
							</span>
						</label>
						{@render details(item)}
					</div>
				{/each}
			</div>
		</section>
	</div>

	{#if error}
		<p class="mt-3 text-sm" role="alert" style="color: var(--color-error-foreground);">{error}</p>
	{/if}

	<footer class="mt-4 flex justify-end">
		{#if match.open_trade_id}
			<a
				href={resolve(`trades/${match.open_trade_id}`)}
				class="rounded-lg px-4 py-2 text-sm font-semibold"
				style="background: var(--surface-raised);"
			>
				Offenen Tausch ansehen
			</a>
		{:else}
			<button
				type="button"
				disabled={submitting || offered.length === 0 || requested.length === 0}
				onclick={propose}
				class="public-action disabled:cursor-not-allowed"
			>
				{submitting ? 'Wird vorgeschlagen …' : 'Tausch vorschlagen'}
			</button>
		{/if}
	</footer>
</article>
