<script lang="ts">
	import { resolve } from '$app/paths';
	import AlphaBadge from '#lib/components/public/AlphaBadge.svelte';
	import AlphaScope from '#lib/components/public/AlphaScope.svelte';
	import { getFeedback } from '#lib/components/public/feedback.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	const auth = getAuthState();
	const feedback = getFeedback();
	const features = [
		[
			'read',
			'Deine Sammlung',
			'Erfasse Auflage und Zustand, füge Fotos oder Notizen hinzu und merke dir, was du gelesen hast. Deine Sammlung kannst du auch offline nutzen.'
		],
		[
			'swap',
			'Wunschliste und Tauschliste',
			'Markiere fehlende und doppelte Hefte. LILLY findet passende Tauschpartner. Du kannst jede Liste einzeln per Link teilen.'
		],
		[
			'community',
			'Andere Sammler',
			'Stöbere in öffentlichen Sammlungen und lies Kommentare zu einzelnen Heften. Dein eigenes Profil und deine Sammlung bleiben privat, bis du sie freigibst.'
		],
		[
			'message',
			'Deine Rückmeldung',
			'Was fehlt dir noch? Schreib uns, was gut klappt und wo du beim Sammeln oder Tauschen auf Schwierigkeiten stößt.'
		]
	];
</script>

<svelte:head><title>Die Alpha – LILLY</title></svelte:head>
<div class={{ guest: auth.isAuthenticated }}>
	<div class="summary">
		<div class="public-wrap">
			<AlphaBadge />
			<h1>Was kann LILLY schon?</h1>
			<div class="guest-intro"><AlphaScope /></div>
			<div class="flex flex-wrap gap-4">
				<a
					href={auth.isAuthenticated ? resolve('collection') : resolve('register')}
					class="public-action"
				>
					{auth.isAuthenticated ? 'Zur Sammlung' : 'Alpha ausprobieren'}<img
						src="/public/arrow.svg"
						alt=""
					/>
				</a>
				<a href={resolve('series')} class="public-action outline-action">
					<img class="ink-icon" src="/public/book.svg" alt="" />Serien ansehen
				</a>
			</div>
		</div>
	</div>
	<section class="public-wrap public-page">
		<h2>Vom ersten Heft zum Tausch</h2>
		{#each features as [icon, heading, description] (icon)}
			<div class="feature">
				<img class="ink-icon" src={`/public/${icon}.svg`} alt="" />
				<h3>{heading}</h3>
				<p>{description}</p>
			</div>
		{/each}
		<button
			type="button"
			class="public-action outline-action"
			onclick={(e) => feedback(e.currentTarget)}
		>
			<img class="ink-icon" src="/public/feedback.svg" alt="" />Feedback geben
		</button>
	</section>
</div>

<style>
	.summary {
		background: var(--paper);
		padding-block: 2.75rem;
	}
	h1 {
		margin-top: 1rem;
	}
	h2 {
		margin-bottom: 1.25rem;
	}
	.feature {
		display: grid;
		grid-template-columns: 2rem minmax(0, 20rem) 1fr;
		gap: 1.25rem;
		padding-block: 1.25rem;
		border-top: 1px solid var(--glass-border);
	}
	@media (width < 55rem) {
		.feature {
			grid-template-columns: 2rem 1fr;
			gap: 0.5rem 1rem;
		}
		.feature p {
			grid-column: 2;
		}
		.summary a {
			width: 100%;
		}
	}
</style>
