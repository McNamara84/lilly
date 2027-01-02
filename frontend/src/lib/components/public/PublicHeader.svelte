<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { withReturnPath } from '#lib/utils/sign-in-return.js';
	import { getFeedback } from './feedback.js';

	const links = [
		{ path: '/', label: 'Startseite' },
		{ path: 'series', label: 'Serien' },
		{ path: 'explore', label: 'Sammlungen' },
		{ path: 'explore/statistics', label: 'Statistik' }
	] as const;
	let menu: HTMLDialogElement;
	let trigger: HTMLButtonElement;
	const feedback = getFeedback();
	const path = $derived(page.url.pathname);
	const activePath = $derived(
		path.startsWith('/issues/') || path.startsWith('/series/')
			? '/series'
			: path.startsWith('/explore/example') ||
				  path.startsWith('/users/') ||
				  path.startsWith('/shared/')
				? '/explore'
				: path
	);
	// Only a browse page or a validated sign-in target may be used for return navigation.
	const target = $derived(
		path === '/login' || path === '/register'
			? page.url.searchParams.get('return_to')
			: /^\/(?:series|issues|users|explore)(?:\/|$)/.test(path)
				? path + page.url.search
				: null
	);
</script>

{#snippet navigation(mobile: boolean)}
	{#each links as { label, path: route } (route)}
		<a
			href={resolve(route)}
			aria-current={activePath === resolve(route) ? 'page' : undefined}
			onclick={() => menu.close()}
			data-testid={route === 'explore'
				? mobile
					? 'mobile-explore-link'
					: 'explore-link'
				: undefined}
		>
			{label}{#if mobile}<img class="ink-icon" src="/public/chevron.svg" alt="" />{/if}
		</a>
	{/each}
{/snippet}
<header>
	<div class="public-wrap bar">
		<a href={resolve('/')} class="wordmark" data-testid="home-link">LILLY</a>
		<nav aria-label="Hauptnavigation">{@render navigation(false)}</nav>
		<div class="account">
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves and validates the target -->
			<a class="login" href={withReturnPath('login', target)}>
				<img class="ink-icon" src="/public/user.svg" alt="" />Anmelden
			</a>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves and validates the target -->
			<a class="public-action ink-action" href={withReturnPath('register', target)}>Registrieren</a>
			<button
				bind:this={trigger}
				class="menu"
				type="button"
				aria-label="Menü öffnen"
				aria-haspopup="dialog"
				onclick={() => menu.showModal()}
			>
				<img class="ink-icon" src="/public/menu.svg" alt="" />
			</button>
		</div>
	</div>
	<dialog bind:this={menu} aria-labelledby="menu-title">
		<div class="heading">
			<h2 id="menu-title">Menü</h2>
			<button aria-label="Menü schließen" type="button" onclick={() => menu.close()}>
				<img class="ink-icon" src="/public/close.svg" alt="" />
			</button>
		</div>
		<nav aria-label="Menü">
			{@render navigation(true)}
			<a href={resolve('alpha')} onclick={() => menu.close()}>
				Über die Alpha<img class="ink-icon" src="/public/chevron.svg" alt="" />
			</a>
			<button
				type="button"
				onclick={() => {
					menu.close();
					feedback(trigger);
				}}
			>
				Feedback geben<img class="ink-icon" src="/public/chevron.svg" alt="" />
			</button>
		</nav>
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves and validates the target -->
		<a class="public-action" href={withReturnPath('register', target)} onclick={() => menu.close()}>
			Registrieren<img src="/public/arrow-small.svg" alt="" />
		</a>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- withReturnPath resolves and validates the target -->
		<a
			class="public-action outline-action"
			href={withReturnPath('login', target)}
			onclick={() => menu.close()}
		>
			<img class="ink-icon" src="/public/user.svg" alt="" />Anmelden
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</dialog>
</header>

<style>
	header {
		position: sticky;
		top: 0;
		z-index: 50;
		background: var(--surface-base);
		box-shadow: inset 0 -1px var(--glass-border);
	}
	.bar,
	nav,
	.account,
	.login,
	.heading,
	button {
		display: flex;
		align-items: center;
		font-weight: 600;
	}
	.bar,
	.heading {
		justify-content: space-between;
	}
	.bar {
		min-height: var(--header-height);
	}
	.account {
		gap: 1.75rem;
	}
	.login {
		gap: 0.5rem;
		min-height: 2.75rem;
	}
	nav {
		gap: 2.375rem;
	}
	nav a {
		padding: 0.625rem 0;
	}
	.bar nav a[aria-current] {
		color: var(--link);
		box-shadow: inset 0 -3px var(--link);
	}
	.bar nav a:hover,
	.login:hover {
		text-decoration: underline;
		text-underline-offset: 0.25em;
	}
	.account .ink-action {
		min-height: 3rem;
		padding: 0.625rem 1.1875rem;
		font-size: 1.0625rem;
	}
	button {
		justify-content: center;
		min-height: 2.875rem;
		min-width: 2.875rem;
	}
	.menu {
		display: none;
		border: 1px solid var(--glass-border);
		border-radius: 0.5rem;
	}
	dialog {
		width: min(100%, 30rem);
		max-width: 100%;
		max-height: 100dvh;
		border: 0;
		background: var(--surface-base);
		color: var(--text-primary);
		padding: 1.5rem var(--gutter);
		margin: 0 0 0 auto;
	}
	dialog::backdrop {
		background: #121d24aa;
	}
	:global(html:has(.guest dialog[open])) {
		overflow: hidden;
	}
	dialog nav {
		display: grid;
		gap: 0;
		margin-block: 0.5rem 1rem;
	}
	dialog nav a[aria-current] {
		color: var(--link);
	}
	dialog nav :is(a, button) {
		display: flex;
		justify-content: space-between;
		align-items: center;
		min-height: 3.75rem;
		border-bottom: 1px solid var(--glass-border);
	}
	dialog .public-action {
		width: 100%;
		margin-bottom: 0.75rem;
	}
	@media (width < 62rem) {
		.bar nav,
		.bar .ink-action,
		.login img {
			display: none;
		}
		.menu {
			display: flex;
		}
		.account {
			gap: 1.1875rem;
			font-size: 1rem;
		}
	}
</style>
