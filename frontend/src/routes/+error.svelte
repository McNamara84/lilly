<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';

	const missing = $derived(page.status === 404);
	const heading = $derived(missing ? 'Seite nicht gefunden' : 'Da ist etwas schiefgegangen');
</script>

<svelte:head><title>{heading} – LILLY</title></svelte:head>

<div class="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-16">
	<PageNotice
		{heading}
		text={missing
			? 'Unter dieser Adresse gibt es nichts. Vielleicht ist der Link veraltet oder vertippt.'
			: 'LILLY konnte die Seite nicht anzeigen. Bitte versuche es erneut.'}
		testid="error-page"
	/>
	<div class="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-sm">
		{#if !missing}
			<!-- Loading everything again also helps when a new version of LILLY replaced files. -->
			<button
				type="button"
				class="cursor-pointer rounded-lg px-4 py-2 font-semibold"
				style="background: var(--color-brand-500); color: #000;"
				onclick={() => location.reload()}
			>
				Seite neu laden
			</button>
		{/if}
		<a href={resolve('/')} class="link py-1">Zur Startseite</a>
		<a href={resolve('explore')} class="link py-1">Entdecken</a>
	</div>
</div>
