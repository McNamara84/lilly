<script lang="ts">
	import { resolve } from '$app/paths';
	let { active }: { active: 'trades' | 'wanted' | 'offers' } = $props();
	const tabs = [
		{ id: 'trades', path: 'trades', name: 'Tausch' },
		{ id: 'wanted', path: 'trades/wanted', name: 'Wunschliste' },
		{ id: 'offers', path: 'trades/offers', name: 'Tauschliste' }
	] as const;
</script>

<nav aria-label="Tauschlisten verwalten">
	{#each tabs as tab (tab.id)}
		<a href={resolve(tab.path)} aria-current={tab.id === active ? 'page' : undefined}>{tab.name}</a>
	{/each}
</nav>

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.875rem;
		font-size: 1.0625rem;
		font-weight: 650;
		border: 1px solid var(--field);
		border-radius: 0.5rem;
		padding: 0.5rem 1.15rem;
	}
	a[aria-current] {
		background: var(--text-primary);
		color: var(--surface-base);
		border-color: transparent;
	}
	a:hover {
		text-decoration: underline;
	}
	@media (width<29rem) {
		nav {
			width: 100%;
			gap: 0.25rem;
		}
		a {
			flex: 1 1 auto;
			padding: 0.5rem 0.3rem;
			font-size: 0.95rem;
		}
	}
</style>
