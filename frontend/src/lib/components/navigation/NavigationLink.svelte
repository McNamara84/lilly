<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';

	interface Props {
		path: '/' | 'collection' | 'trades' | 'messages' | 'profile' | 'explore' | 'admin';
		label: string;
		displayName?: string;
		testid: string;
		/** Path data of a Lucide icon that is shown below `md`. Without it the link is always text. */
		icon?: string;
		/** `tab` stacks icon and label for the bottom bar, `compact` keeps only the icon. */
		narrow?: 'tab' | 'compact';
		/** Set for areas that need a connection: explains why the link does nothing offline. */
		offline_hint?: string;
		/** Other paths that belong to this area, without a leading slash. */
		areas?: readonly string[];
		class?: string;
	}

	let {
		path,
		label,
		displayName,
		testid,
		icon,
		narrow = 'compact',
		offline_hint,
		areas = [],
		class: className = ''
	}: Props = $props();

	const offline = getOfflineStatus();

	const unavailable = $derived(offline_hint !== undefined && !offline.online);
	const current = $derived.by(() => {
		const href = resolve(path);
		const { pathname } = page.url;
		if (pathname === href) return 'page';
		// Every page lies below the start page, so it has no area.
		const paths = [...(path === '/' ? [] : [href]), ...areas.map((area) => `/${area}`)];
		return paths.some((area) => pathname === area || pathname.startsWith(`${area}/`))
			? 'true'
			: undefined;
	});

	function requireConnection(event: MouseEvent) {
		if (unavailable) event.preventDefault();
	}
</script>

<a
	href={resolve(path)}
	class={[
		'member-nav-link',
		'group text-sm text-(--text-secondary) decoration-(--link) decoration-2 underline-offset-4 md:rounded md:px-2 md:py-1 md:aria-[current]:text-(--text-primary) md:aria-[current]:underline',
		!icon && 'rounded px-2 py-1 aria-[current]:text-(--text-primary) aria-[current]:underline',
		icon &&
			narrow === 'compact' &&
			'max-md:rounded-lg max-md:p-2 max-md:aria-[current]:bg-brand-500 max-md:aria-[current]:text-black',
		icon &&
			narrow === 'tab' &&
			'max-md:flex max-md:flex-auto max-md:flex-col max-md:items-center max-md:justify-center max-md:gap-0.5 max-md:text-xs max-md:aria-[current]:text-(--text-primary)',
		className
	]}
	aria-current={current}
	aria-disabled={offline_hint === undefined ? undefined : unavailable}
	title={unavailable ? offline_hint : undefined}
	onclick={requireConnection}
	data-testid={testid}
>
	{#if icon}
		<span
			class={[
				'md:hidden',
				narrow === 'tab' &&
					'rounded-full px-3 py-0.5 group-aria-[current]:bg-brand-500 group-aria-[current]:text-black'
			]}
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
				<path d={icon}></path>
			</svg>
		</span>
	{/if}
	<span class={[icon && narrow === 'compact' && 'max-md:sr-only', displayName && 'xl:sr-only']}>
		{label}
	</span>
	{#if displayName}<span class="hidden xl:flex items-center gap-2">
			<span class="member-avatar" aria-hidden="true">{Array.from(displayName)[0]}</span><span
				class="truncate max-w-28"
				data-testid="user-display-name"
			>
				{displayName}
			</span>
		</span>{/if}
</a>
