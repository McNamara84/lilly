<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import { featureFor, type Preview } from './featured.svelte.js';
	let {
		series,
		preview,
		children
	}: {
		series: { slug?: string; name: string; genre: string | null };
		preview?: Preview;
		children?: Snippet;
	} = $props();
	const feature = $derived(featureFor(series.name));
	const slug = $derived(series.slug ?? preview?.series.slug);
	let failed = $state(false);
</script>

<a
	class="tile"
	href={slug ? resolve(`series/${slug}`) : resolve('series')}
	data-testid="series-card"
>
	<div class={['scene', { portrait: feature && !feature.subtitle, landscape: feature?.subtitle }]}>
		{#if preview?.second?.cover_local_path && !failed}
			<img
				class="motif"
				src={preview.second.cover_local_path}
				alt=""
				onerror={() => (failed = true)}
			/>
		{/if}
		<div class="text">
			{#if series.genre}<span class="genre">{series.genre}</span>{/if}
			<h2>
				{feature?.name ?? series.name}
			</h2>
			{#if feature?.subtitle}<p>{feature.subtitle}</p>{/if}
		</div>
		<span class="action">
			{feature ? 'Hefte ansehen' : 'Zur Serie'} <img src="/public/arrow.svg" alt="" />
		</span>
	</div>
	{@render children?.()}
</a>

<style>
	.tile {
		display: block;
		min-width: 0;
		container-type: inline-size;
	}
	.scene {
		--base: var(--landscape-panel);
		position: relative;
		overflow: hidden;
		isolation: isolate;
		border-radius: 10px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: clamp(1.0625rem, 4cqw, 1.5rem) clamp(1.125rem, 5cqw, 1.75rem)
			clamp(0.625rem, 3cqw, 1.0625rem);
		min-height: clamp(11.25rem, 36.1cqw, 13.625rem);
		gap: 0.5rem;
		background: var(--base);
		color: white;
	}
	.portrait {
		--base: var(--portrait-panel);
	}
	.motif {
		position: absolute;
		z-index: -2;
		max-width: none;
		opacity: 0.98;
		left: 34.8%;
		top: calc(31% - 35.4cqw);
		width: 81%;
	}
	.portrait .motif {
		left: 7.2%;
		top: calc(47% - 71.76cqw);
		width: 104%;
	}
	.scene::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		background:
			linear-gradient(to right, var(--base) 41.5%, transparent 68.5%),
			linear-gradient(transparent 50%, rgb(0 0 0 / 0.32));
	}
	.portrait::before {
		background: linear-gradient(to right, var(--base) 54.8%, transparent 70%);
	}
	.genre {
		font:
			700 clamp(0.9375rem, 3.8cqw, 1.0625rem)/1.3 'Barlow Condensed',
			sans-serif;
		color: var(--gold);
		letter-spacing: 0.075em;
		text-transform: uppercase;
	}
	.text {
		max-width: 60%;
		display: grid;
		gap: 0.375rem;
	}
	.text h2 {
		font-size: clamp(1.5rem, 7.5cqw, 2.125rem);
		text-wrap: balance;
	}
	p {
		font-size: clamp(1rem, 3cqw, 1.125rem);
		line-height: 1.35;
		font-weight: 500;
	}
	.action {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		min-height: 2.5rem;
		font-size: clamp(1rem, 3cqw, 1.125rem);
		font-weight: 700;
	}
	.tile:hover .action {
		text-decoration: underline;
		text-underline-offset: 0.25em;
	}
	@container (width < 27rem) {
		.landscape .motif {
			width: 108.4%;
			left: 25%;
			top: calc(31% - 47cqw);
		}
		.scene::before {
			background: linear-gradient(to right, var(--base) 42%, transparent 72%);
		}
		.portrait::before {
			background: linear-gradient(to right, var(--base) 54%, transparent 72%);
		}
		.text {
			max-width: 58%;
		}
	}
</style>
