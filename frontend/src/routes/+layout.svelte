<script lang="ts">
	import '../app.css';
	import { initAuth, getAuthState, performLogout } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import FeedbackDialog from '#lib/components/feedback/FeedbackDialog.svelte';
	import NavigationLink from '#lib/components/navigation/NavigationLink.svelte';
	import NotificationBell from '#lib/components/notifications/NotificationBell.svelte';
	import OfflineStatus from '#lib/components/offline/OfflineStatus.svelte';
	import { getOfflineStatus, initializeOfflineStatus } from '#lib/offline/status.svelte.js';
	import { initializePwaLifecycle } from '#lib/offline/pwa.svelte.js';

	let { children } = $props();

	// The main areas: a bar at the bottom of narrow screens, text links in the header from `md` on.
	const MAIN_LINKS = [
		{
			path: '/',
			label: 'Übersicht',
			testid: 'dashboard-link',
			icon: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
			// The wordmark next to the text links already leads here.
			class: 'md:hidden'
		},
		{
			path: 'collection',
			label: 'Sammlung',
			testid: 'collection-link',
			icon: 'm16 6 4 14M12 6v14M8 8v12M4 4v16'
		},
		{
			path: 'trades',
			label: 'Tausch',
			testid: 'trades-link',
			icon: 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4',
			offline_hint: 'Tauschabgleich benötigt eine Internetverbindung'
		},
		{
			path: 'messages',
			label: 'Nachrichten',
			testid: 'messages-link',
			icon: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
			offline_hint: 'Nachrichten benötigen eine Internetverbindung'
		},
		{
			path: 'profile',
			label: 'Profil',
			testid: 'profile-link',
			icon: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'
		}
	] as const;
	const SEARCH_ICON = 'm21 21-4.34-4.34M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z';
	const SHIELD_ICON =
		'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z';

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
	class="min-h-screen pt-14 pb-(--bottom-nav-space)"
	style="background-color: var(--surface-base); color: var(--text-primary);"
>
	<header class="fixed top-0 left-0 right-0 z-50 h-14 flex items-center justify-between px-4">
		<!-- A blur on the header itself would tie the fixed bottom bar to the header, not the screen. -->
		<div class="glass-nav absolute inset-0 -z-10"></div>
		<div class="flex flex-col items-start">
			<a
				href={resolve('/')}
				class="text-xl font-bold tracking-tight"
				style="color: var(--color-brand-700);"
			>
				LILLY
			</a>
			<FeedbackDialog />
		</div>
		<div class="flex items-center gap-1 md:gap-3">
			{#if auth.isAuthenticated && auth.user}
				<nav
					class="bottom-nav flex md:gap-3"
					aria-label="Hauptnavigation"
					data-testid="main-navigation"
				>
					{#each MAIN_LINKS as link (link.path)}
						<NavigationLink {...link} narrow="tab" />
					{/each}
				</nav>
			{/if}
			<NavigationLink
				path="explore"
				label="Entdecken"
				testid="explore-link"
				icon={auth.isAuthenticated ? SEARCH_ICON : undefined}
				offline_hint="Entdecken benötigt eine Internetverbindung"
			/>
			{#if auth.isAuthenticated && auth.user}
				{#if auth.isAdmin}
					<NavigationLink path="admin" label="Admin" testid="admin-link" icon={SHIELD_ICON} />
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

	{#key auth.user?.id}
		<OfflineStatus signedIn={auth.isAuthenticated} />
	{/key}
	<main>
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
</div>
