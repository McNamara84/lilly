<script lang="ts">
	/** More would keep the footer out of reach. */
	const AUTOMATIC_LOADS = 3;

	interface Props {
		shown: number;
		total: number;
		has_more: boolean;
		loading: boolean;
		error: string | null;
		/** `requested` tells a click from loading while scrolling. */
		onload: (requested: boolean) => void;
	}

	let { shown, total, has_more, loading, error, onload }: Props = $props();

	let button = $state<HTMLButtonElement>();
	// Not reactive: a click must not load a second time right away.
	let automaticLoads = AUTOMATIC_LOADS;

	const label = $derived(loading ? 'Lädt …' : error ? 'Erneut versuchen' : 'Weitere laden');

	$effect(() => {
		// An observer stays silent while the button remains visible, so each page needs a new one.
		void shown;
		if (!button || loading || error || typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver(
			(observations) => {
				if (automaticLoads === 0 || !observations.some(({ isIntersecting }) => isIntersecting)) {
					return;
				}
				automaticLoads--;
				onload(false);
			},
			{ rootMargin: '600px' }
		);
		observer.observe(button);
		return () => observer.disconnect();
	});

	function loadOnRequest() {
		if (loading) return;
		automaticLoads = AUTOMATIC_LOADS;
		onload(true);
	}
</script>

<div class="mt-6 flex flex-col items-center gap-3 text-center">
	<p
		class="text-xs"
		style="color: var(--text-tertiary);"
		role="status"
		data-testid="collection-count"
	>
		{shown.toLocaleString('de-DE')} von {total.toLocaleString('de-DE')} Einträgen
	</p>

	{#if error}
		<p class="text-sm" style="color: var(--color-error-foreground);" role="alert">{error}</p>
	{/if}

	{#if has_more}
		<!-- Stays focusable while loading, so that the keyboard position is kept. -->
		<button
			type="button"
			bind:this={button}
			class="cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold aria-disabled:cursor-default aria-disabled:opacity-60"
			style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
			aria-disabled={loading}
			onclick={loadOnRequest}
			data-testid="collection-load-more"
		>
			{label}
		</button>
	{/if}
</div>
