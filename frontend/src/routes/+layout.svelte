<script lang="ts">
	import '../app.css';
	import '../public.css';
	import PublicHeader from '#lib/components/public/PublicHeader.svelte';
	import { setFeedback } from '#lib/components/public/feedback.js';
	import { releases } from '#lib/changelog.js';
	import { initAuth, getAuthState, performLogout } from '#lib/stores/auth.svelte.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import FeedbackDialog from '#lib/components/feedback/FeedbackDialog.svelte';
	import NavigationLink from '#lib/components/navigation/NavigationLink.svelte';
	import ThemeMenu from '#lib/components/navigation/ThemeMenu.svelte';
	import NotificationBell from '#lib/components/notifications/NotificationBell.svelte';
	import OfflineStatus from '#lib/components/offline/OfflineStatus.svelte';
	import { getOfflineStatus, initializeOfflineStatus } from '#lib/offline/status.svelte.js';
	import { getPwaState, initializePwaLifecycle, promptInstall } from '#lib/offline/pwa.svelte.js';
	import { initializeTheme } from '#lib/theme.svelte.js';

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
			icon: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
			areas: ['account']
		}
	] as const;
	const SEARCH_ICON = 'm21 21-4.34-4.34M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z';
	const SHIELD_ICON =
		'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z';

	const auth = getAuthState();
	// Keep the member layout on protected routes while the browser restores the session.
	// The individual pages still handle sign-in and permission checks.
	const memberAreas = ['account', 'admin', 'collection', 'messages', 'profile', 'trades'];
	const publicLayout = $derived(
		!auth.isAuthenticated && !memberAreas.includes(page.url.pathname.split('/')[1])
	);
	const offline = getOfflineStatus();
	const pwa = getPwaState();
	let main = $state<HTMLElement>();
	let feedback = $state<FeedbackDialog>();
	setFeedback((opener) => void feedback?.open(opener));

	$effect(() => initializeTheme());

	$effect(() => {
		initAuth();
		initializeOfflineStatus();
		initializePwaLifecycle();
	});

	function skipToContent(event: MouseEvent) {
		// Following the link would add an entry to the history.
		event.preventDefault();
		if (!main) return;
		// Not permanently: a click on anything that cannot have the focus would move it here.
		main.tabIndex = -1;
		main.addEventListener('blur', () => main?.removeAttribute('tabindex'), { once: true });
		main.focus();
	}

	async function handleLogout() {
		if ((await performLogout().catch(() => true)) === false) return;
		await goto(resolve('login'), { replace: true });
	}
</script>

<svelte:head>
	<title>LILLY – Listing Inventory for Lovely Little Yellowbacks</title>
</svelte:head>

<a
	href="#main"
	class="fixed left-2 top-2 z-60 -translate-y-20 rounded-lg px-4 py-2 font-semibold shadow-xl focus:translate-y-0"
	style="background: var(--surface-raised); color: var(--link);"
	onclick={skipToContent}
	data-testid="skip-link"
>
	Zum Inhalt springen
</a>

{#if auth.logoutError}
	<p
		role="alert"
		class="fixed top-[calc(4rem+var(--status-height))] left-4 right-4 z-50 rounded-lg bg-red-950 p-4 text-white"
	>
		{auth.logoutError}
	</p>
{/if}

<div
	class={publicLayout ? 'guest' : 'min-h-screen pt-14 pb-(--bottom-nav-space)'}
	style="background-color: var(--surface-base); color: var(--text-primary);"
>
	{#if publicLayout}
		<PublicHeader />
	{:else}
		<header class="fixed top-0 left-0 right-0 z-50 h-14 flex items-center justify-between px-4">
			<!-- A blur on the header itself would tie the fixed bottom bar to the header, not the screen. -->
			<div class="glass-nav absolute inset-0 -z-10"></div>
			<div class="flex flex-col items-start">
				<!-- From `md` on it is the only link to the overview. -->
				<a
					href={resolve('/')}
					class="text-xl font-bold tracking-tight decoration-2 underline-offset-4 md:aria-[current]:underline"
					style="color: var(--link);"
					aria-current={page.url.pathname === resolve('/') ? 'page' : undefined}
					data-testid="home-link"
				>
					LILLY
				</a>
				<FeedbackDialog bind:this={feedback} />
			</div>
			<div class="flex items-center gap-1 md:gap-3">
				{#if auth.user}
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
					icon={SEARCH_ICON}
					offline_hint="Entdecken benötigt eine Internetverbindung"
					areas={['series', 'issues', 'users']}
				/>
				{#if auth.user}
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
				<ThemeMenu />
			</div>
		</header>
	{/if}

	<OfflineStatus member={auth.isAuthenticated} />

	<main bind:this={main} id="main" class="outline-none">
		{@render children()}
	</main>
	<footer
		class={publicLayout ? 'public-footer' : 'px-4 py-6 text-center text-xs'}
		style:color={publicLayout ? undefined : 'var(--text-secondary)'}
		data-testid="site-footer"
	>
		{#if publicLayout}
			<div class="footer-brand">
				<a aria-label="LILLY – Zur Startseite" class="wordmark" href={resolve('/')}>LILLY</a>
				<a href={resolve('alpha')}>Alpha v{releases[0].version}</a>
			</div>
		{/if}
		<nav aria-label="Rechtliches" class="flex items-center justify-center gap-4">
			{#if publicLayout}
				<FeedbackDialog inline bind:this={feedback} />
			{/if}
			<a href={resolve('imprint')} class="underline" data-testid="footer-imprint-link">Impressum</a>

			<a href={resolve('privacy')} class="underline" data-testid="footer-privacy-link">
				Datenschutz
			</a>
		</nav>
		{#if publicLayout}<div class="scheme"><ThemeMenu /></div>{/if}
		{#if pwa.canInstall}
			<button
				type="button"
				class="mt-4 min-h-8 cursor-pointer underline"
				onclick={promptInstall}
				data-testid="pwa-install-button"
			>
				LILLY installieren
			</button>
		{/if}
	</footer>
</div>

<style>
	.public-footer {
		background: var(--night);
		color: var(--on-night);
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		padding: 1.625rem max(var(--gutter), (100% - var(--measure)) / 2);
		gap: 0.75rem 1.5rem;
		font-size: 1.0625rem;
		font-weight: 600;
	}
	.footer-brand {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		margin-right: auto;
		font-size: 1rem;
		color: var(--on-night-muted);
	}
	.footer-brand .wordmark {
		color: var(--on-night);
	}
	.public-footer nav {
		gap: clamp(0.875rem, 2.2vw, 2rem);
		flex-wrap: wrap;
	}
	.public-footer a {
		display: inline-flex;
		align-items: center;
		min-height: 2.75rem;
		text-decoration: none;
	}
	.public-footer a:hover {
		text-decoration: underline;
	}
	.public-footer :global(:focus-visible) {
		outline-color: var(--gold);
	}
	.scheme {
		position: relative;
		color: var(--text-primary);
	}
	.scheme :global(button) {
		color: white !important;
		min-width: 44px;
		min-height: 44px;
	}
	.scheme :global(#theme-menu) {
		top: auto;
		bottom: 100%;
		right: 0;
	}
	@media (width < 45rem) {
		.public-footer {
			padding-block: 1.5rem;
			font-size: 0.95rem;
			gap: 0.5rem;
		}
		.public-footer nav {
			order: 1;
			width: 100%;
			justify-content: space-between;
		}
	}
</style>
