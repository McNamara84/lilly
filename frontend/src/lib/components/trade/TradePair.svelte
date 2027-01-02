<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Trade } from '#lib/api/trades.js';
	import { issueNumberLabel, numberedEditionLabel } from '#lib/collection/editions.js';
	import IssueCover from '#lib/components/collection/IssueCover.svelte';
	let { trade, compact = false }: { trade: Trade; compact?: boolean } = $props();
</script>

<div class={['pair', { compact }]}>
	{#each [trade.my_offers, trade.partner_offers] as items, side (side)}
		<section>
			<h2 class={['tagline', compact && 'sr-only']}>{side ? 'Du erhältst' : 'Du bietest'}</h2>
			<ul>
				{#each items as item (item.issue_id + ':' + item.copy_number)}
					<li>
						<a href={resolve(`issues/${item.issue_id}`)}>
							<div aria-hidden="true">
								<IssueCover
									src={item.cover_local_path}
									cover_edition={item.cover_edition}
									issue_number={item.issue_number}
									issue_number_end={item.issue_number_end}
									title={item.title}
									class="mx-auto w-full max-w-48 aspect-[2/3] rounded-sm shadow-lg"
								/>
							</div>
							<strong>
								{item.series_name} #{issueNumberLabel(item)}{#if !compact}:{/if}
							</strong>
							{#if !compact}<span>{item.title}</span>{/if}
						</a>
						{#if !compact}<small>
								<span class="sr-only"> ·</span>
								{[item.condition_grade, numberedEditionLabel(item, 'duplicate')]
									.filter(Boolean)
									.join(' · ')}
							</small>{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/each}
	<span class="exchange"><img src="/member/swap.svg" alt="" /></span>
</div>

<style>
	.pair {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		position: relative;
		text-align: center;
		gap: clamp(1.75rem, 4vw, 4rem);
		align-items: start;
	}
	.pair h2 {
		color: var(--text-secondary);
		margin-bottom: 1.25rem;
	}
	li + li {
		border-top: 1px solid var(--glass-border);
		padding-top: 1.5rem;
		margin-top: 1.5rem;
	}
	strong {
		display: block;
		font: 700 clamp(1.125rem, 1.8vw, 1.5rem)/1.16 var(--serif);
		margin-block: 1rem 0.5rem;
		letter-spacing: -0.03em;
	}
	small {
		display: block;
		color: var(--text-secondary);
		margin-top: 0.375rem;
		font-size: 0.95rem;
	}
	a:hover strong {
		text-decoration: underline;
	}
	.exchange {
		position: absolute;
		left: 50%;
		top: min(50%, 12.5rem);
		translate: -50% -50%;
		width: clamp(2rem, 4vw, 4rem);
		aspect-ratio: 1;
		border-radius: 50%;
		background: var(--night);
		display: grid;
		place-items: center;
	}
	.exchange img {
		width: 50%;
	}
	.compact {
		gap: 2.5rem;
	}
	.compact strong {
		font:
			700 1rem/1.35 Inter,
			sans-serif;
	}
	.compact .exchange {
		top: min(40%, 8rem);
		width: 2rem;
	}
	@media (width<38rem) {
		.pair h2 {
			font-size: 0.875rem;
		}
		.pair {
			font-size: 1rem;
		}
		.exchange {
			top: min(38%, 9rem);
		}
	}
</style>
