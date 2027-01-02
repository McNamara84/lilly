<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Trade, TradeMatch } from '#lib/api/trades.js';
	import { issueNumberLabel } from '#lib/collection/editions.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	let { trade, match, online }: { trade?: Trade; match?: TradeMatch; online: boolean } = $props();
	const suggestion = $derived(trade ?? match);
	const target = $derived(trade?.id ?? match?.open_trade_id);
	const label = $derived(
		trade?.status === 'accepted'
			? 'Vereinbart'
			: trade?.role === 'responder'
				? 'Neuer Vorschlag'
				: target
					? 'Offener Tausch'
					: 'Tauschvorschlag'
	);
	const offered = $derived(suggestion?.my_offers[0]);
	const requested = $derived(suggestion?.partner_offers[0]);
</script>

<a
	class={['spotlight', { illustrated: online && offered && requested }]}
	href={online ? (target ? resolve(`trades/${target}`) : resolve('trades')) : resolve('collection')}
	data-testid="trade-spotlight"
>
	<div class="copy">
		<span class="tagline"><img src="/member/swap.svg" alt="" />{online ? label : 'Offline'}</span>
		{#if suggestion && online}
			<h2>Tausch mit {suggestion.partner.display_name}</h2>
			{#if trade?.my_completion_confirmed_at}<p>
					Du hast den Erhalt bestätigt. Die Bestätigung der anderen Seite steht noch aus.
				</p>
			{:else if trade?.partner_completion_confirmed_at}<p>
					Dein Heft ist angekommen. Hast du deins schon erhalten?
				</p>
			{:else if trade?.status === 'accepted'}<p>Klärt jetzt den Versand in euren Nachrichten.</p>
			{:else if offered && requested && suggestion.partner_offers.length === 1 && suggestion.my_offers.length === 1}
				<p>
					{featureFor(requested.series_name)?.name ?? requested.series_name}
					{issueNumberLabel(requested)} für {featureFor(offered.series_name)?.name ??
						offered.series_name}
					{issueNumberLabel(offered)}
				</p>
			{:else}<p>
					Du bietest {suggestion.my_offers.length} und bekommst {suggestion.partner_offers.length}
					{suggestion.partner_offers.length === 1 ? 'Heft' : 'Hefte'}.
				</p>{/if}
		{:else if online}
			<h2>Dein nächster Tausch</h2>
			<p>Trage deine Wünsche und doppelten Hefte ein. LILLY findet passende Tauschpartner.</p>
		{:else}
			<h2>Deine Sammlung</h2>
			<p>Du kannst deine gespeicherten Hefte auch offline ansehen.</p>
		{/if}
		<span class="action">
			{online ? (suggestion ? 'Tausch ansehen' : 'Zum Tausch') : 'Zum Regal'}<img
				src="/member/arrow.svg"
				alt=""
			/>
		</span>
	</div>
	{#if online && offered && requested}
		<div class="pair" aria-hidden="true">
			{#each [offered, requested] as issue, i (i)}
				<IssueCover
					src={issue.cover_local_path}
					cover_edition={issue.cover_edition}
					issue_number={issue.issue_number}
					issue_number_end={issue.issue_number_end}
					title={issue.title}
					class="jack"
					priority
				/>
			{/each}
		</div>
	{/if}
</a>

<style>
	.spotlight {
		min-width: 0;
		position: relative;
		display: flex;
		align-items: center;
		isolation: isolate;
		overflow: hidden;
		border-radius: 0.94rem;
		color: var(--on-night);
		background: var(--night);
		padding: clamp(1.125rem, 2.4vw, 2rem);
		min-height: 20rem;
	}
	.spotlight::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		background:
			linear-gradient(to right, var(--night) 35%, transparent),
			url(/public/panorama.webp) right center / auto 100% no-repeat;
		opacity: 0.5;
	}
	.copy {
		display: grid;
		gap: 0.94rem;
		justify-items: start;
		width: 51%;
		max-width: 23rem;
		min-width: 0;
	}
	.tagline,
	.action {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.spotlight .tagline {
		color: var(--gold);
		font-size: 1.0625rem;
	}
	.spotlight h2 {
		font-size: clamp(1.75rem, 2.7vw, 2.375rem);
		text-wrap: initial;
	}
	p {
		font-size: 1.125rem;
		line-height: 1.45;
	}
	.action {
		min-height: 3.125rem;
		background: var(--gold);
		padding: 0.6rem 1.15rem;
		font-size: 1.0625rem;
		font-weight: 700;
		color: var(--on-gold);
		border-radius: 0.5rem;
	}
	a:hover .action {
		text-decoration: underline;
	}
	.pair {
		display: flex;
		align-items: center;
		position: absolute;
		right: 4%;
		width: 40%;
	}
	.pair :global(.jack) {
		width: 50%;
		aspect-ratio: 2/3;
		box-shadow: 0 6px 16px #0005;
		border-radius: 3px;
		rotate: -10deg;
		translate: 0 5%;
	}
	.pair :global(.jack:last-child) {
		rotate: 9deg;
		translate: -5% -5%;
	}
	@media (width<68rem) {
		.spotlight {
			min-height: 15rem;
		}
		.copy {
			gap: 0.7rem;
			width: 52%;
		}
		.spotlight .tagline {
			font-size: 0.94rem;
		}
		p,
		.action {
			font-size: 1rem;
		}
		.action {
			min-height: 2.8125rem;
			padding-inline: 0.85rem;
		}
	}
	@media (width<36rem) {
		.spotlight::before {
			background-position: center;
		}
		.copy {
			width: 55%;
		}
		.pair {
			right: 1%;
			width: 42%;
		}
		.pair :global(.jack) {
			width: 56%;
		}
		.pair :global(.jack:last-child) {
			translate: -28% -7%;
		}
	}
	@media (width<27rem) {
		.action {
			padding-inline: 0.6rem;
			white-space: nowrap;
			font-size: 0.94rem;
		}
		.action img {
			display: none;
		}
		.spotlight {
			padding: 1rem;
		}
	}
	.spotlight:not(.illustrated) .copy {
		width: 85%;
		max-width: 29rem;
	}
	@media (width<22rem) {
		.action {
			padding-inline: 0.4rem;
			font-size: 0.875rem;
		}
		.spotlight .tagline {
			gap: 0.25rem;
			font-size: 0.875rem;
		}
	}
</style>
