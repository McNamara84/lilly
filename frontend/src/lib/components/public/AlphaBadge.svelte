<script lang="ts">
	import { resolve } from '$app/paths';
	import { releases } from '#lib/changelog.js';
</script>

<a class="badge" href={resolve('alpha')}><span>Alpha</span> v{releases[0].version}</a>

<style>
	.badge {
		color: var(--link);
		display: inline-flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 2.75rem;
		font-size: 1.125rem;
		font-weight: 700;
	}
	.badge:hover {
		text-decoration: underline;
	}
	span {
		border-radius: 4px;
		padding: 0.2rem 0.6875rem;
		color: white;
		background: var(--color-brand-700);
		font:
			700 1.125rem/1.3 'Barlow Condensed',
			sans-serif;
		text-transform: uppercase;
		letter-spacing: 0.075em;
	}
</style>
