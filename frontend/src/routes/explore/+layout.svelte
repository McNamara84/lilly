<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import OnlineOnly from '#lib/components/offline/OnlineOnly.svelte';

	let { children } = $props();

	const LINKS = [
		{ path: 'explore', label: 'Sammlungen' },
		{ path: 'explore/statistics', label: 'Statistik' }
	] as const;

	function isCurrent(path: string): boolean {
		return page.url.pathname.replace(/\/$/, '') === path;
	}
</script>

<OnlineOnly feature="Entdecken">
	<div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
		<nav aria-label="Entdecken" class="mb-6 flex gap-2 text-sm" data-testid="explore-navigation">
			{#each LINKS as { path, label } (path)}
				<a
					href={resolve(path)}
					class="rounded-lg px-4 py-2 font-semibold"
					style={isCurrent(resolve(path))
						? 'background: var(--color-brand-500); color: #000;'
						: 'background: var(--glass); border: 1px solid var(--glass-border);'}
					aria-current={isCurrent(resolve(path)) ? 'page' : undefined}
				>
					{label}
				</a>
			{/each}
		</nav>
		{@render children()}
	</div>
</OnlineOnly>
