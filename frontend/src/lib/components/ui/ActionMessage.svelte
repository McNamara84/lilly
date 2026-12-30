<script lang="ts" module>
	export interface ActionResult {
		kind: 'success' | 'error';
		text: string;
		/** Nobody pressed the button at this place, so the page must not move. */
		automatic?: boolean;
	}
</script>

<script lang="ts">
	/** Tells the result of an action next to its button. */
	interface Props {
		/** Set it to null when the action starts, so that the last result does not stay. */
		result: ActionResult | null;
		testid: string;
	}

	let { result, testid }: Props = $props();

	const reveal = (element: HTMLElement) => {
		if (!result?.automatic) element.scrollIntoView({ block: 'nearest' });
	};
</script>

{#snippet message({ kind, text }: ActionResult)}
	<!-- A new element for each result, because screen readers do not repeat an unchanged text. -->
	{#key result}
		<p
			class="mt-3 flex items-start gap-2 text-sm break-words"
			style="color: var(--color-{kind}-foreground);"
			role={kind === 'error' ? 'alert' : undefined}
			data-testid={testid}
			{@attach reveal}
		>
			<svg
				class="mt-0.5 shrink-0"
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.5"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				{#if kind === 'success'}
					<path d="m5 13 4 4L19 7"></path>
				{:else}
					<path d="M12 3 2 21h20L12 3Zm0 7v5m0 3v.01"></path>
				{/if}
			</svg>
			<span class="min-w-0">{text}</span>
		</p>
	{/key}
{/snippet}

<!-- Screen readers only watch a region that already exists when its text appears. -->
<div role="status">
	{#if result?.kind === 'success'}{@render message(result)}{/if}
</div>
{#if result?.kind === 'error'}{@render message(result)}{/if}
