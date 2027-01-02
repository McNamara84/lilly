<script lang="ts">
	import { initials } from '#lib/community/initials.js';

	/** Decorative: the name of the member is always shown next to it. */
	let { name, src }: { name: string; src: string | null } = $props();
</script>

<span
	class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full font-bold"
	style="background: var(--mint, var(--surface-raised));"
	aria-hidden="true"
	data-testid="member-avatar"
>
	{#if src}
		<img {src} alt="" class="h-full w-full object-cover" loading="lazy" />
	{:else}
		{initials(name)}
	{/if}
</span>
