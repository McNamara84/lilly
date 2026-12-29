<script lang="ts">
	import { page } from '$app/state';
	import { getAdminReports, loadAdminReports } from '#lib/stores/admin-reports.svelte.js';
	import { getAdminWarnings, loadAdminWarnings } from '#lib/stores/admin-warnings.svelte.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	let { children } = $props();

	const auth = getAuthState();
	const warnings = getAdminWarnings();
	const reports = getAdminReports();

	$effect(() => {
		if (!auth.isLoading) {
			if (!auth.isAuthenticated) {
				requireSignIn();
			} else if (!auth.isAdmin) {
				goto(resolve('/'));
			}
		}
	});

	// Every change of the admin page refreshes the numbers next to the links.
	$effect(() => {
		if (!auth.isAdmin || !page.url.pathname) return;
		void loadAdminWarnings();
		void loadAdminReports();
	});
</script>

{#if auth.isAdmin}
	<div class="min-h-[calc(100vh-3.5rem)] px-4 py-8 sm:px-6 lg:px-8">
		<nav class="mb-6 flex flex-wrap gap-4" aria-label="Admin-Navigation">
			<a
				href={resolve('admin/series')}
				class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
				style="color: var(--text-secondary); background-color: var(--surface-raised);"
				data-testid="admin-nav-series"
			>
				Serien
			</a>
			<a
				href={resolve('admin/import')}
				class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
				style="color: var(--text-secondary); background-color: var(--surface-raised);"
				data-testid="admin-nav-import"
			>
				Import
			</a>
			<a
				href={resolve('admin/warnings')}
				class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
				style="color: var(--text-secondary); background-color: var(--surface-raised);"
				data-testid="admin-nav-warnings"
			>
				Hinweise{warnings.count > 0 ? ` (${warnings.count})` : ''}
			</a>
			<a
				href={resolve('admin/reports')}
				class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
				style="color: var(--text-secondary); background-color: var(--surface-raised);"
				data-testid="admin-nav-reports"
			>
				Meldungen{reports.count > 0 ? ` (${reports.count})` : ''}
			</a>
			<a
				href={resolve('admin/trades')}
				class="text-sm font-medium px-3 py-1.5 rounded-lg transition-colors"
				style="color: var(--text-secondary); background-color: var(--surface-raised);"
				data-testid="admin-nav-trades"
			>
				Tausche
			</a>
		</nav>
		{@render children()}
	</div>
{/if}
