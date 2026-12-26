<script lang="ts">
	import '../app.css';
	import { initAuth, getAuthState, performLogout } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import NotificationBell from '#lib/components/notifications/NotificationBell.svelte';
	import OfflineStatus from '#lib/components/offline/OfflineStatus.svelte';
	import { getOfflineStatus, initializeOfflineStatus } from '#lib/offline/status.svelte.js';
	import { initializePwaLifecycle } from '#lib/offline/pwa.svelte.js';

	let { children } = $props();

	let theme = $state<'dark' | 'light'>('dark');
	const auth = getAuthState();
	const offline = getOfflineStatus();

	$effect(() => {
		const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		// Reading `theme` here would rerun the effect on every toggle and undo the user's choice.
		const systemTheme = prefersDark ? 'dark' : 'light';
		theme = systemTheme;
		document.documentElement.setAttribute('data-theme', systemTheme);
	});

	$effect(() => {
		initAuth();
		initializeOfflineStatus();
		initializePwaLifecycle();
	});

	function requireConnection(event: MouseEvent) {
		if (!offline.online) event.preventDefault();
	}

	function toggleTheme() {
		theme = theme === 'dark' ? 'light' : 'dark';
		document.documentElement.setAttribute('data-theme', theme);
	}

	async function handleLogout() {
		if ((await performLogout().catch(() => true)) === false) return;
		await goto(resolve('login'));
	}
</script>

<svelte:head>
	<title>LILLY – Listing Inventory for Lovely Little Yellowbacks</title>
</svelte:head>

{#if auth.logoutError}
	<p role="alert" class="fixed top-16 left-4 right-4 z-50 rounded-lg bg-red-950 p-4 text-white">
		{auth.logoutError}
	</p>
{/if}

<div
	class="min-h-screen"
	style="background-color: var(--surface-base); color: var(--text-primary);"
>
	<header
		class="glass-nav fixed top-0 left-0 right-0 z-50 h-14 flex items-center justify-between px-4"
	>
		<a
			href={resolve('/')}
			class="text-xl font-bold tracking-tight"
			style="color: var(--color-brand-700);"
		>
			LILLY
		</a>
		<div class="flex items-center gap-3">
			<a
				href={resolve('explore')}
				class="rounded px-2 py-1 text-sm {auth.isAuthenticated ? 'hidden md:inline' : ''}"
				style="color: var(--text-secondary);"
				aria-disabled={!offline.online}
				title={!offline.online ? 'Entdecken benötigt eine Internetverbindung' : undefined}
				onclick={requireConnection}
				data-testid="explore-link"
			>
				Entdecken
			</a>
			{#if auth.isAuthenticated && auth.user}
				<a
					href={resolve('collection')}
					class="text-sm px-2 py-1 rounded"
					style="color: var(--text-secondary);"
					data-testid="collection-link"
				>
					Sammlung
				</a>
				<a
					href={resolve('profile')}
					class="text-sm px-2 py-1 rounded"
					style="color: var(--text-secondary);"
					data-testid="profile-link"
				>
					Profil
				</a>
				<a
					href={resolve('trades')}
					class="text-sm px-2 py-1 rounded"
					style="color: var(--text-secondary);"
					aria-disabled={!offline.online}
					title={!offline.online ? 'Tauschabgleich benötigt eine Internetverbindung' : undefined}
					onclick={requireConnection}
					data-testid="trades-link"
				>
					Tausch
				</a>
				<a
					href={resolve('messages')}
					class="hidden rounded px-2 py-1 text-sm sm:inline"
					style="color: var(--text-secondary);"
					aria-disabled={!offline.online}
					title={!offline.online ? 'Nachrichten benötigen eine Internetverbindung' : undefined}
					onclick={requireConnection}
					data-testid="messages-link"
				>
					Nachrichten
				</a>
				{#if auth.isAdmin}
					<a
						href={resolve('admin')}
						class="text-sm px-2 py-1 rounded"
						style="color: var(--text-secondary);"
						data-testid="admin-link"
					>
						Admin
					</a>
				{/if}
				<span
					class="text-sm hidden lg:inline"
					style="color: var(--text-secondary);"
					data-testid="user-display-name"
				>
					{auth.user.display_name}
				</span>
				{#if offline.online}
					<NotificationBell />
				{/if}
				<button
					onclick={handleLogout}
					class="p-2 rounded-lg transition-colors cursor-pointer"
					style="color: var(--text-secondary);"
					aria-label="Abmelden"
					data-testid="header-logout-button"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
						<polyline points="16 17 21 12 16 7"></polyline>
						<line x1="21" y1="12" x2="9" y2="12"></line>
					</svg>
				</button>
			{/if}
			<button
				onclick={toggleTheme}
				class="p-2 rounded-lg transition-colors cursor-pointer"
				style="color: var(--text-secondary);"
				aria-label={theme === 'dark' ? 'Zum hellen Modus wechseln' : 'Zum dunklen Modus wechseln'}
			>
				{#if theme === 'dark'}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="4"></circle>
						<path d="M12 2v2"></path>
						<path d="M12 20v2"></path>
						<path d="m4.93 4.93 1.41 1.41"></path>
						<path d="m17.66 17.66 1.41 1.41"></path>
						<path d="M2 12h2"></path>
						<path d="M20 12h2"></path>
						<path d="m6.34 17.66-1.41 1.41"></path>
						<path d="m19.07 4.93-1.41 1.41"></path>
					</svg>
				{:else}
					<svg
						xmlns="http://www.w3.org/2000/svg"
						width="20"
						height="20"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					>
						<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
					</svg>
				{/if}
			</button>
		</div>
	</header>

	<main class="pt-14">
		{@render children()}
	</main>
	<footer
		class="px-4 py-6 text-center text-xs"
		style="color: var(--text-secondary);"
		data-testid="site-footer"
	>
		<nav aria-label="Rechtliches" class="flex items-center justify-center gap-4">
			<a href={resolve('imprint')} class="underline" data-testid="footer-imprint-link">Impressum</a>

			<a href={resolve('privacy')} class="underline" data-testid="footer-privacy-link">
				Datenschutz
			</a>
		</nav>
	</footer>
	<OfflineStatus />
</div>
