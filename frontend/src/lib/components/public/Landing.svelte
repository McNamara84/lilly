<script lang="ts">
	import { resolve } from '$app/paths';
	import AlphaBadge from './AlphaBadge.svelte';
	import AlphaScope from './AlphaScope.svelte';
	import CoverArt from './CoverArt.svelte';
	import SeriesTile from './SeriesTile.svelte';
	import { featured, seriesPreviews } from './featured.svelte.js';
	const previews = seriesPreviews();
	const steps = [
		[
			'read',
			'Hefte erfassen',
			'Halte fest, welche Hefte du hast, in welchem Zustand sie sind und was du schon gelesen hast.'
		],
		[
			'bookmark',
			'Lücken finden',
			'Setze fehlende Ausgaben auf deine Wunschliste. Beim nächsten Flohmarkt hast du sie dabei.'
		],
		[
			'swap',
			'Doppelte tauschen',
			'Biete doppelte Hefte an. LILLY zeigt dir, mit wem du passende Ausgaben tauschen kannst.'
		]
	];
</script>

<svelte:head>
	<link
		rel="preload"
		as="image"
		href="/public/panorama-mobile.webp"
		media="(width < 54rem)"
		fetchpriority="high"
	/>
	<link
		rel="preload"
		as="image"
		href="/public/panorama.webp"
		media="(width >= 54rem)"
		fetchpriority="high"
	/>
</svelte:head>

<section class="hero" data-testid="public-home">
	<div class="public-wrap">
		<div class="copy">
			<AlphaBadge />
			<h1>Heftromane sammeln <em>und tauschen.</em></h1>
			<p class="wide">
				Mit LILLY behältst du den Überblick über deine Hefte, entdeckst Lücken in deiner Sammlung
				und findest passende Tauschpartner.
			</p>
			<p class="narrow">
				Verwalte deine Sammlung, finde fehlende Hefte und tausche doppelte Ausgaben mit anderen
				Fans.
			</p>
			<div class="actions">
				<a class="public-action" href={resolve('register')}>
					<span class="wide">Alpha ausprobieren</span><span class="narrow">Alpha testen</span><img
						class="wide"
						src="/public/arrow.svg"
						alt=""
					/><img class="narrow" src="/public/arrow-small.svg" alt="" />
				</a>
				<a class="public-action outline-action" href={resolve('series')}>
					<img class="wide ink-icon" src="/public/book.svg" alt="" /><span class="wide">
						Serien ansehen
					</span><span class="narrow">Zu den Serien</span>
				</a>
			</div>
		</div>
	</div>
	<div class="picture"><CoverArt {previews} priority /></div>
</section>
<section class="series public-wrap">
	<h2>Serien in der Alpha</h2>
	<a class="public-link" href={resolve('alpha')}>
		Mehr zur Alpha<img class="ink-icon" src="/public/more.svg" alt="" />
	</a>
	<div class="scope"><AlphaScope /></div>
	<div class="tiles">
		{#each featured as series (series.slug)}
			<SeriesTile {series} preview={previews[series.slug]} />
		{/each}
	</div>
</section>
<section class="steps">
	<div class="public-wrap">
		<h2>So funktioniert LILLY</h2>
		<ol>
			{#each steps as [icon, title, description] (icon)}
				<li>
					<img src={`/public/${icon}.svg`} class="ink-icon" alt="" />
					<div>
						<h3>{title}</h3>
						<p>{description}</p>
					</div>
				</li>
			{/each}
		</ol>
	</div>
</section>

<style>
	.hero {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		background: var(--paper);
		border-bottom: 1px solid var(--glass-border);
	}
	.picture {
		position: absolute;
		top: 50%;
		translate: 0 -50%;
		right: max(0px, 50% - 45rem);
		width: min(59.584%, 53.625rem);
	}
	/* Only the text and actions sit above the artwork. The empty part of the row
	   must not intercept clicks on a cover. */
	.copy > :global(*) {
		z-index: 1;
	}
	.copy {
		display: flex;
		flex-direction: column;
		align-items: start;
		gap: clamp(1rem, 1.6vw, 1.4375rem);
		min-height: min(38.61vw, 34.75rem);
		justify-content: center;
		padding-block: 1.75rem;
	}
	.hero h1 {
		font-size: clamp(2.15rem, 4.58vw, 4.125rem);
		letter-spacing: -0.041em;
		line-height: 1.1;
	}
	em {
		display: block;
		color: var(--link);
		font-size: 1.06em;
		letter-spacing: -0.034em;
	}
	.copy p {
		font-size: clamp(1.0625rem, 1.46vw, 1.3125rem);
		color: var(--text-secondary);
		max-width: min(38.1vw, 34.25rem);
	}
	.actions {
		display: flex;
		gap: 1rem;
		margin-top: 0.5rem;
		flex-wrap: wrap;
	}
	.actions a {
		min-height: 3.625rem;
	}
	.narrow {
		display: none;
	}
	.series {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 0.5rem 1rem;
		padding-block: 2.25rem 3rem;
	}
	.series h2,
	.steps h2 {
		font-size: clamp(1.875rem, 3vw, 2.5rem);
	}
	.scope,
	.tiles {
		grid-column: 1/-1;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 1.5rem;
		margin-top: 0.875rem;
	}
	.steps {
		background: var(--surface-overlay);
		padding-block: 2.75rem 3.25rem;
	}
	ol {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 2.5rem;
		margin-top: 1.625rem;
	}
	li {
		display: flex;
		align-items: flex-start;
		gap: 1rem;
	}
	li p {
		margin-top: 0.5rem;
		color: var(--text-secondary);
		font-size: 1.0625rem;
	}
	.steps h3 {
		font-size: 1.5625rem;
	}
	@media (width > 90rem) {
		.picture {
			mask-image: linear-gradient(to left, transparent, black 10%);
		}
	}
	@media (width < 75rem) {
		.actions {
			gap: 0.625rem;
		}
		.actions a {
			font-size: 1rem;
			padding: 0.75rem;
			min-height: 3.125rem;
		}
		.copy {
			gap: 0.875rem;
		}
	}
	@media (width < 62rem) {
		.wide {
			display: none;
		}
		.narrow {
			display: block;
		}
		.copy {
			gap: 0.8125rem;
			padding-block: 1rem 0.75rem;
		}
		.actions {
			margin-top: 0.25rem;
		}
		ol {
			grid-template-columns: 1fr;
			gap: 1.375rem;
		}
	}
	@media (40rem < width < 54rem) {
		.hero .copy {
			align-items: center;
			text-align: center;
			padding-top: 1.75rem;
		}
		.hero .picture {
			mask-image: linear-gradient(to right, transparent, black 10%, black 90%, transparent);
		}
	}
	@media (width < 54rem) {
		.picture {
			position: relative;
			top: auto;
			translate: none;
			width: 100%;
			margin-inline: auto;
			max-width: 40rem;
		}
		.copy p {
			max-width: 34rem;
		}
		.hero h1 {
			font-size: clamp(1.75rem, 8.97vw, 3.5rem);
			letter-spacing: -0.039em;
			line-height: 1.18;
		}
		.copy {
			min-height: 0;
		}
		.actions {
			width: 100%;
			max-width: 28rem;
		}
		.actions a {
			flex: auto;
			padding-inline: 0.625rem;
		}
		.series {
			grid-template-columns: 1fr;
			padding-block: 1.25rem 2rem;
		}
		.series a {
			order: 4;
			justify-self: start;
		}
		.tiles {
			grid-template-columns: 1fr;
			gap: 1rem;
			margin-top: 0.25rem;
		}
		.steps {
			padding-block: 1.875rem;
		}
		.steps h3 {
			font-size: 1.375rem;
		}
	}
	@media (width < 23rem) {
		.actions a {
			width: 100%;
		}
	}
</style>
