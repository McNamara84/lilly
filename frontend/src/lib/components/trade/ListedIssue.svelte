<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import type { TradeOffer, WantedEntry } from '#lib/api/trades.js';
	import { issueNumberLabel } from '#lib/collection/editions.js';
	import { featureFor } from '#lib/components/public/featured.svelte.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	let { item, children }: { item: TradeOffer | WantedEntry; children: Snippet } = $props();
</script>

<article class="panel" data-testid={'offering_user_id' in item ? 'offer-card' : 'wanted-card'}>
	<IssueCover
		src={item.cover_local_path}
		cover_edition={item.cover_edition}
		issue_number={item.issue_number}
		issue_number_end={item.issue_number_end}
		title={item.title}
		class="w-full aspect-[2/3] rounded-sm shadow-md"
	/>
	<div>
		<p class="tagline">
			{featureFor(item.series_name)?.name ?? item.series_name} #{issueNumberLabel(item)}
		</p>
		<h2><a href={resolve(`issues/${item.issue_id}`)}>{item.title}</a></h2>
		{@render children()}
	</div>
	<a class="member-link" href={resolve(`issues/${item.issue_id}`)}>
		Heft ansehen<img class="ink-icon" src="/member/arrow.svg" alt="" />
	</a>
</article>

<style>
	article {
		display: grid;
		align-items: center;
		gap: 1.25rem;
		grid-template-columns: clamp(5rem, 9vw, 7.5rem) minmax(0, 1fr) auto;
	}
	h2 {
		margin-block: 0.375rem;
	}
	h2 a:hover {
		text-decoration: underline;
	}
	@media (width<40rem) {
		article {
			grid-template-columns: 5rem minmax(0, 1fr);
			gap: 0.5rem 1rem;
		}
		article > a {
			grid-column: 2;
		}
		article h2 {
			font-size: 1.3rem;
		}
	}
</style>
