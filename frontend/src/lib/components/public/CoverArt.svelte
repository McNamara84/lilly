<script lang="ts">
	import { resolve } from '$app/paths';
	import { featured, type Preview } from './featured.svelte.js';
	let { previews, priority = false }: { previews: Record<string, Preview>; priority?: boolean } =
		$props();
	let failed = $state<Record<string, boolean>>({});
</script>

<div class="art">
	<picture>
		<source media="(width < 54rem)" srcset="/public/panorama-mobile.webp" />
		<img
			src="/public/panorama.webp"
			loading={priority ? 'eager' : 'lazy'}
			fetchpriority={priority ? 'high' : 'auto'}
			alt=""
		/>
	</picture>
	{#each featured as series (series.slug)}
		{const issue = $derived(previews[series.slug]?.first)}
		<a
			class={series.slug}
			href={issue ? resolve(`issues/${issue.id}`) : resolve(`series/${series.slug}`)}
			aria-label={issue ? `${series.name}, Heft 1 – ${issue.title}` : series.name}
		>
			{#if issue?.cover_local_path && !failed[series.slug]}
				<img
					src={issue.cover_local_path}
					loading={priority ? 'eager' : 'lazy'}
					fetchpriority={priority ? 'high' : 'auto'}
					alt=""
					onerror={() => (failed[series.slug] = true)}
				/>
			{:else}
				<img class="logo" loading="lazy" src={`/series-logos/${series.slug}.webp`} alt="" />
			{/if}
		</a>
	{/each}
</div>

<style>
	.art {
		position: relative;
		isolation: isolate;
		width: 100%;
		aspect-ratio: 858/556;
	}
	picture,
	picture::after {
		position: absolute;
		inset: 0;
	}
	picture::after {
		content: '';
		background: linear-gradient(to right, var(--paper) 11.5%, transparent 32%);
	}
	a {
		position: absolute;
		width: 30.77%;
		box-shadow:
			2px 15px 20px #10181d54,
			0 2px 5px #10181d52,
			-1px 2px var(--paper);
		background: var(--night);
		transition: scale 0.18s;
		border-radius: 2px;
	}
	a::after {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: 4%;
		background: linear-gradient(to right, #18232a77, #ffffff35 43%, transparent);
	}
	a:focus-visible,
	a:hover {
		scale: 1.04;
		z-index: 1;
		outline: 3px solid white;
		outline-offset: 3px;
	}
	.john-sinclair {
		aspect-ratio: 2/3;
		left: 26.46%;
		top: 11.87%;
		rotate: -10deg;
	}
	.maddrax {
		aspect-ratio: 55/80;
		left: 53.5%;
		top: 17.45%;
		rotate: 9deg;
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: inherit;
	}
	.logo {
		object-fit: contain;
		padding: 5%;
	}
	@media (prefers-reduced-motion: reduce) {
		a {
			transition: none;
		}
		a:hover,
		a:focus-visible {
			scale: 1;
		}
	}
	@media (width < 54rem) {
		.art {
			aspect-ratio: 390/270;
		}
		picture::after {
			background: linear-gradient(var(--paper), transparent 8.5%);
		}
		a {
			width: 33.33%;
			box-shadow:
				2px 6px 9px #10181d54,
				0 2px 5px #10181d52,
				-1px 2px var(--paper);
		}
		.john-sinclair {
			left: 18.97%;
			top: 10.92%;
		}
		.maddrax {
			left: 50%;
			top: 16.1%;
		}
	}
</style>
