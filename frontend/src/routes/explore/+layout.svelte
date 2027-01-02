<script lang="ts">
	import { page } from '$app/state';
	import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
	import OnlineOnly from '#lib/components/offline/OnlineOnly.svelte';

	let { children } = $props();
</script>

<OnlineOnly feature="Entdecken">
	<div class="browse member-content mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
		<ExploreNavigation />
		{#if page.url.pathname !== '/explore/example'}
			<p class="kicker guest-only mb-2">Sammlergemeinschaft</p>
		{/if}
		{@render children()}
	</div>
</OnlineOnly>
