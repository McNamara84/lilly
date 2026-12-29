<script lang="ts">
	import ExploreNavigation from '#lib/components/navigation/ExploreNavigation.svelte';
	import OnlineOnly from '#lib/components/offline/OnlineOnly.svelte';

	let { children } = $props();
</script>

<OnlineOnly feature="Entdecken">
	<div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
		<ExploreNavigation />
		{@render children()}
	</div>
</OnlineOnly>
