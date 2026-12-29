<script lang="ts">
	import { tick } from 'svelte';
	import { cancelOneSidedTrade, fetchOneSidedTrades, type OneSidedTrades } from '#lib/api/admin.js';
	import { ApiError } from '#lib/errors/index.js';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	let current = $state<OneSidedTrades | null>(null);
	let loadFailed = $state(false);
	let message = $state('');
	/** ID of the trade that the open question is about. */
	let ending = $state<number | null>(null);
	let heading: HTMLHeadingElement;

	const formatDate = (value: string) =>
		parseApiTimestamp(value).toLocaleDateString('de-DE', {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric'
		});

	async function load() {
		try {
			current = await fetchOneSidedTrades();
			loadFailed = false;
		} catch {
			loadFailed = true;
		}
	}

	$effect(() => {
		void load();
	});

	async function end() {
		if (ending === null) return;
		const id = ending;
		message = '';
		try {
			await cancelOneSidedTrade(id);
			message = `Tausch Nr. ${id} wurde beendet.`;
		} catch (cause) {
			if (!(cause instanceof ApiError) || cause.code !== 'trade_not_one_sided') throw cause;
			message = 'Dieser Tausch wartet nicht mehr auf eine Bestätigung.';
		}
		await load();
	}

	async function closeQuestion() {
		ending = null;
		await tick();
		// The button that opened the question may have disappeared together with its entry.
		if (document.activeElement === document.body) heading.focus();
	}
</script>

<svelte:head>
	<title>Tausche – LILLY Admin</title>
</svelte:head>

<h1
	bind:this={heading}
	tabindex="-1"
	class="mb-2 text-2xl font-bold"
	style="color: var(--text-primary);"
	data-testid="admin-trades-title"
>
	Tausche
</h1>
<p class="mb-6 text-sm" style="color: var(--text-secondary);">
	Bei diesen Tauschen hat erst eine Seite den Erhalt bestätigt. Oft ist das zweite Paket nur noch
	unterwegs. Die Mitglieder können den Tausch nicht mehr selbst abbrechen. Kommt eine Seite nicht
	weiter, meldet sie sich über „Feedback“.
</p>

{#if loadFailed}
	<div
		class="mb-4 rounded-lg p-4"
		style="background-color: var(--color-error-100); color: var(--color-error-700);"
		role="alert"
		data-testid="error-message"
	>
		Die Tausche konnten nicht geladen werden.
		<button class="cursor-pointer underline" onclick={load}>Erneut versuchen</button>
	</div>
{/if}
<p
	role="status"
	class="mb-4 text-sm empty:hidden"
	style="color: var(--text-primary);"
	data-testid="trade-message"
>
	{message}
</p>

{#if current}
	{#if current.trades.length === 0}
		<p style="color: var(--text-secondary);" data-testid="empty-state">
			Zurzeit wartet kein Tausch auf eine zweite Bestätigung.
		</p>
	{:else if current.total > current.trades.length}
		<p class="mb-4 text-sm" data-testid="more-trades">
			Du siehst die ältesten {current.trades.length} von {current.total} Tauschen. Die übrigen rücken
			nach.
		</p>
	{/if}
	<ul class="space-y-4">
		{#each current.trades as trade (trade.id)}
			<li>
				<article
					class="glass-elevated rounded-lg p-4 sm:p-5"
					aria-labelledby="trade-{trade.id}"
					data-testid="one-sided-trade"
				>
					<h2 id="trade-{trade.id}" class="font-semibold">Tausch Nr. {trade.id}</h2>
					<p class="mt-2 text-sm">
						{trade.confirmed_by} hat den Erhalt am {formatDate(trade.confirmed_at)} bestätigt. Es fehlt
						die Bestätigung von {trade.waiting_for}.
					</p>
					<p class="mt-1 text-sm" style="color: var(--text-secondary);">
						{trade.issue_count} Hefte, angenommen am {formatDate(trade.accepted_at)}
					</p>
					<button
						type="button"
						class="btn variant-soft mt-4"
						style="color: var(--color-error-foreground);"
						onclick={() => (ending = trade.id)}
						aria-describedby="trade-{trade.id}"
						data-testid="end-trade-button"
					>
						Tausch beenden
					</button>
				</article>
			</li>
		{/each}
	</ul>
{:else if !loadFailed}
	<p style="color: var(--text-secondary);" data-testid="loading-indicator">Lade Tausche …</p>
{/if}

{#if ending !== null}
	<ConfirmDialog
		heading="Tausch Nr. {ending} beenden?"
		confirm_label="Tausch beenden"
		onconfirm={end}
		onclose={closeQuestion}
	>
		<p>
			Der Tausch wird für beide abgebrochen. Ihre Hefte sind wieder frei, und beide erhalten eine
			Benachrichtigung. Die Sammlungen ändern sich nicht. Danach können sich beide dort nicht mehr
			schreiben.
		</p>
	</ConfirmDialog>
{/if}
