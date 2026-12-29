<script lang="ts">
	import { createHistoryLayer } from '#lib/utils/history-layer.svelte.js';

	let { onback }: { onback: () => void } = $props();

	const layer = createHistoryLayer(() => onback());
	export const { enter, leave } = layer;
</script>
