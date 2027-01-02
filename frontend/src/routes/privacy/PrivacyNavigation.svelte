<script lang="ts">
	import { resolve } from '$app/paths';

	let { to }: { to?: 'home' | 'contents' } = $props();
	const sections = [
		'1. Verantwortlicher',
		'2. Erhobene Daten',
		'3. Zweck der Verarbeitung',
		'4. Anmeldung mit Passkey, Google oder GitHub',
		'5. Öffentliche Freigaben',
		'6. Rechtsgrundlage',
		'7. Speicherdauer',
		'8. Ihre Rechte',
		'9. Cookies und Speicher im Browser',
		'10. Empfänger und externe Dienste',
		'11. Kontakt'
	];
</script>

{#if to === 'home'}
	<a class="guest-only public-link mb-4" href={resolve('/')}>
		<img class="ink-icon" src="/public/back.svg" alt="" />Zur Startseite
	</a>
{:else if to === 'contents'}
	<a class="public-link mt-2" href={resolve('privacy#inhalt')}>Zum Inhaltsverzeichnis ↑</a>
{:else}
	<nav id="inhalt" class="policy-index mb-8 rounded-xl p-5" aria-label="Inhalt">
		<h2>Inhalt</h2>
		{#each sections as title, i (title)}
			<a href={resolve(`privacy#abschnitt-${i + 1}`)} class="public-link">
				{title}<img class="ink-icon" src="/public/more.svg" alt="" />
			</a>
		{/each}
	</nav>
{/if}

<style>
	.policy-index {
		background: var(--paper, var(--surface-overlay));
	}
	.policy-index a {
		display: flex;
		justify-content: space-between;
		padding-block: 0.625rem;
	}
	.policy-index h2 {
		font-weight: 700;
	}
</style>
