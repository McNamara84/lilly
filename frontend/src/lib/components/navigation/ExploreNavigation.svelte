<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';

	const LINKS = [
		{ path: 'explore', label: 'Sammlungen' },
		{ path: 'series', label: 'Serien' },
		{ path: 'explore/statistics', label: 'Statistik' }
	] as const;

	const pathname = $derived(page.url.pathname.replace(/\/$/, ''));

	function isCurrent(path: (typeof LINKS)[number]['path']): boolean {
		const target = resolve(path);
		return pathname === target || (path === 'series' && pathname.startsWith(`${target}/`));
	}
</script>

<nav
	aria-label="Entdecken"
	class="mb-6 flex flex-wrap gap-2 text-sm"
	data-testid="explore-navigation"
>
	{#each LINKS as { path, label } (path)}
		<a
			href={resolve(path)}
			class="rounded-lg px-4 py-2 font-semibold"
			style={isCurrent(path)
				? 'background: var(--color-brand-500); color: #000;'
				: 'background: var(--glass); border: 1px solid var(--glass-border);'}
			aria-current={isCurrent(path) ? 'page' : undefined}
		>
			{label}
		</a>
	{/each}
</nav>
