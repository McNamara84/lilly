<script lang="ts">
	import TradeNavigation from '#lib/components/trade/TradeNavigation.svelte';
	import { tick, untrack } from 'svelte';
	import TradePair from '#lib/components/trade/TradePair.svelte';
	import MemberAvatar from '#lib/components/community/MemberAvatar.svelte';
	import ConditionGuide from '#lib/components/collection/ConditionGuide.svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { errorMessage, isNotFound } from '#lib/errors/index.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import {
		acceptTrade,
		cancelTrade,
		completeTrade,
		fetchTrade,
		type Trade
	} from '#lib/api/trades.js';
	import MessageThread from '#lib/components/messages/MessageThread.svelte';
	import RatingSummary from '#lib/components/trade/RatingSummary.svelte';
	import TradeRating from '#lib/components/trade/TradeRating.svelte';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { isPossibleId } from '#lib/utils/route-id.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const tradeId = $derived(Number(page.params.id));
	let trade = $state<Trade | null>(null);
	let loading = $state(true);
	let actionPending = $state(false);
	let notFound = $state(false);
	let loadError = $state<string | null>(null);
	let error = $state<string | null>(null);
	let question = $state<'cancel' | 'complete' | null>(null);
	let heading = $state<HTMLHeadingElement>();
	// The parcel has arrived, so nobody can withdraw any more.
	const locked = $derived(
		trade?.status === 'accepted' &&
			Boolean(trade.my_completion_confirmed_at || trade.partner_completion_confirmed_at)
	);

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) requireSignIn();
		else if (auth.isAuthenticated) {
			const id = tradeId;
			untrack(() => void load(id));
		}
	});

	async function load(id: number) {
		// It was about the trade that is left now. Answers go to the one in the address.
		question = null;
		error = loadError = null;
		if (trade?.id !== id) trade = null;
		notFound = !isPossibleId(id);
		loading = !notFound && trade === null;
		if (notFound) return;
		try {
			const loaded = await fetchTrade(id);
			if (id === tradeId) trade = loaded;
		} catch (cause) {
			if (id !== tradeId) return;
			notFound = isNotFound(cause);
			if (!notFound) loadError = errorMessage(cause, 'Der Tausch konnte nicht geladen werden.');
		} finally {
			if (id === tradeId) loading = false;
		}
	}

	/** Explains a change by the partner or an administrator and shows the new state. */
	async function explainChange(cause: unknown): Promise<boolean> {
		const code = (cause as { code?: string } | null)?.code;
		if (code !== 'trade_receipt_confirmed' && code !== 'invalid_trade_transition') return false;
		try {
			trade = await fetchTrade(tradeId);
		} catch {
			// The message below is still true.
		}
		error =
			code === 'trade_receipt_confirmed'
				? `${trade?.partner.display_name} hat den Erhalt gerade bestätigt. Der Tausch lässt sich nicht mehr abbrechen.`
				: 'Der Tausch hat sich inzwischen geändert.';
		return true;
	}

	async function accept() {
		actionPending = true;
		try {
			trade = await acceptTrade(tradeId);
			error = null;
		} catch (cause) {
			if (!(await explainChange(cause)))
				error = errorMessage(cause, 'Der Tausch konnte nicht angenommen werden.');
		} finally {
			actionPending = false;
		}
	}

	async function cancel() {
		try {
			await cancelTrade(tradeId);
			if (trade)
				trade = { ...trade, status: 'cancelled', cancellation_reason: 'cancelled_by_participant' };
			error = null;
		} catch (cause) {
			if (!(await explainChange(cause))) throw cause;
		}
	}

	async function complete() {
		try {
			trade = await completeTrade(tradeId);
			error = null;
		} catch (cause) {
			if (!(await explainChange(cause))) throw cause;
		}
	}

	async function closeQuestion() {
		question = null;
		await tick();
		// The button that opened the question may have disappeared.
		if (document.activeElement === document.body) heading?.focus();
	}

	function statusLabel(status: Trade['status']): string {
		return {
			proposed: 'Vorgeschlagen',
			accepted: 'Aktiv',
			cancelled: 'Abgebrochen',
			completed: 'Abgeschlossen'
		}[status];
	}
</script>

<svelte:head>
	<title>{notFound ? 'Tausch nicht gefunden' : 'Tausch-Details'} – LILLY</title>
</svelte:head>
<div class="member-content">
	<a href={resolve('trades')} class="link text-sm">← Zurück zum Tausch</a>
	{#if loading}
		<p class="mt-6">Tausch wird geladen …</p>
	{:else if notFound}
		<div class="mt-6">
			<PageNotice
				heading="Tausch nicht gefunden"
				text="Diesen Tausch gibt es nicht, oder du bist nicht daran beteiligt."
				testid="trade-not-found"
			/>
		</div>
	{:else if loadError}
		<div class="mt-6">
			<PageNotice
				heading="Da ist etwas schiefgegangen"
				text={loadError}
				onretry={() => load(tradeId)}
				testid="error-message"
			/>
		</div>
	{:else if trade}
		<div class="member-title">
			<h1 bind:this={heading} tabindex="-1" class="mt-3">
				Tausch mit {trade.partner.display_name}
			</h1>
			<TradeNavigation active="trades" />
		</div>
		<div class="trade-workspace">
			<div>
				<div class="panel"><TradePair {trade} /></div>
				<ConditionGuide />
			</div>
			<div class="deal">
				<header
					class="flex flex-wrap gap-3 items-center mb-5 pb-4 border-b border-[var(--glass-border)]"
				>
					<MemberAvatar name={trade.partner.display_name} src={trade.partner.avatar_path} />
					<div class="grow min-w-0">
						<strong class="text-xl">{trade.partner.display_name}</strong>
						{#if trade.partner.location}<p class="flex items-center gap-1 text-sm">
								<img class="ink-icon" src="/member/pin.svg" alt="" />{trade.partner.location}
							</p>{/if}
						{#if trade.partner.id !== null}<RatingSummary
								summary={trade.partner_rating_summary}
							/>{/if}
					</div>
					<span class="member-badge">{statusLabel(trade.status)}</span>
				</header>
				{#if trade.status === 'proposed'}
					<h2 class="mb-3">
						{trade.role === 'responder'
							? 'Passt der Tausch für dich?'
							: 'Dein Vorschlag ist unterwegs'}
					</h2>
					<p>
						{trade.role === 'responder'
							? 'Wenn du annimmst, könnt ihr den Versand in den Nachrichten klären.'
							: 'Sobald dein Vorschlag angenommen wird, könnt ihr den Versand vereinbaren.'}
					</p>
				{/if}
				<p class="mt-2 text-sm" style="color: var(--text-secondary);">
					Vorgeschlagen am {parseApiTimestamp(trade.proposed_at).toLocaleString('de-DE')}
				</p>
				{#if trade.cancellation_reason === 'cancelled_by_admin'}
					<p class="glass-elevated mt-5 rounded-xl p-5 text-sm" data-testid="trade-ended-by-admin">
						Die Administration hat diesen Tausch beendet. Eure Sammlungen wurden nicht angepasst.
						Trage erhaltene und abgegebene Hefte bitte selbst ein.
					</p>
				{/if}

				{#if trade.status === 'accepted' || trade.status === 'completed'}
					<section
						class="glass-elevated mt-5 rounded-xl p-5"
						aria-labelledby="completion-heading"
						aria-live="polite"
						data-testid="trade-completion"
					>
						<h2 id="completion-heading" class="font-semibold">Tauschabschluss</h2>
						<p class="mt-2 text-sm" style="color: var(--text-secondary);">
							Die Sammlungen werden erst aktualisiert, wenn beide Seiten den Erhalt bestätigt haben.
						</p>
						<ul class="mt-3 space-y-1 text-sm">
							<li>
								Deine Bestätigung:
								{trade.my_completion_confirmed_at
									? parseApiTimestamp(trade.my_completion_confirmed_at).toLocaleString('de-DE')
									: 'ausstehend'}
							</li>
							<li>
								Bestätigung von {trade.partner.display_name}:
								{trade.partner_completion_confirmed_at
									? parseApiTimestamp(trade.partner_completion_confirmed_at).toLocaleString('de-DE')
									: 'ausstehend'}
							</li>
						</ul>
						{#if trade.status === 'accepted' && !trade.my_completion_confirmed_at}
							<button
								type="button"
								onclick={() => (question = 'complete')}
								class="mt-4 public-action"
								data-testid="complete-trade-button"
							>
								Tausch als erhalten bestätigen
							</button>
						{:else if trade.status === 'accepted'}
							<p class="mt-3 text-sm" data-testid="completion-waiting">
								Warten auf die Bestätigung der anderen Seite.
							</p>
						{:else if trade.completed_at}
							<p class="mt-3 text-sm" data-testid="completion-finished">
								Abgeschlossen am {parseApiTimestamp(trade.completed_at).toLocaleString('de-DE')}.
							</p>
						{/if}
						{#if locked}
							<p
								class="mt-3 text-sm"
								style="color: var(--text-secondary);"
								data-testid="trade-locked-hint"
							>
								Der Erhalt ist schon bestätigt, deshalb lässt sich der Tausch nicht mehr abbrechen.
								Kommt ihr nicht weiter, schreib über „Feedback“ an die Administration und nenne
								Tausch Nr. {trade.id}.
							</p>
						{/if}
					</section>
				{/if}

				{#if trade.status === 'completed'}
					{#key trade.id}
						<TradeRating {trade} onchange={(changed) => (trade = changed)} />
					{/key}
				{/if}

				{#if error}<p class="mt-4" role="alert" style="color: var(--color-error-foreground);">
						{error}
					</p>{/if}
				{#if (trade.status === 'proposed' || trade.status === 'accepted') && !locked}
					<div class="mt-5 grid gap-3">
						{#if trade.status === 'proposed' && trade.role === 'responder'}
							<button type="button" onclick={accept} disabled={actionPending} class="public-action">
								<img class="confirm" src="/member/check.svg" alt="" /> Tausch annehmen
							</button>
						{/if}
						<button
							type="button"
							onclick={() => (question = 'cancel')}
							disabled={actionPending}
							class="cursor-pointer rounded-lg px-4 py-2 font-semibold disabled:opacity-50"
							style="background: var(--glass); color: var(--color-error-foreground);"
							data-testid="cancel-trade-button"
						>
							Tausch abbrechen
						</button>
					</div>
				{/if}

				<a
					class="public-action outline-action w-full mt-4"
					href={resolve(`messages/${trade.thread_id}`)}
				>
					<img class="ink-icon" src="/member/message.svg" alt="" /> Nachrichten lesen
				</a>
				{#if trade.status === 'proposed'}
					<p
						class="mt-5 border-t border-[var(--glass-border)] pt-4 text-sm text-[var(--text-secondary)]"
					>
						Erst wenn ihr beide den Erhalt bestätigt, wechseln die Hefte die Sammlung.
					</p>
				{/if}
			</div>
		</div>
		<section class="mt-8">
			<h2 class="mb-3 text-xl font-semibold">Nachrichten</h2>
			{#key trade.thread_id}
				<MessageThread threadId={trade.thread_id} />
			{/key}
		</section>

		{#if question === 'cancel'}
			<ConfirmDialog
				heading="Tausch abbrechen?"
				confirm_label="Tausch abbrechen"
				cancel_label="Tausch behalten"
				onconfirm={cancel}
				onclose={closeQuestion}
			>
				<p>
					Der Tausch endet für euch beide, und ihr könnt euch dazu nicht mehr schreiben. Eure
					Sammlungen bleiben unverändert.
				</p>
				{#if trade.status === 'accepted'}
					<p>Falls schon Hefte unterwegs sind, sprecht euch vorher ab.</p>
				{/if}
			</ConfirmDialog>
		{:else if question === 'complete'}
			<ConfirmDialog
				heading="Erhalt bestätigen?"
				confirm_label="Erhalt bestätigen"
				onconfirm={complete}
				onclose={closeQuestion}
			>
				{#if trade.partner_completion_confirmed_at}
					<p>
						Das lässt sich nicht zurücknehmen. {trade.partner.display_name} hat schon bestätigt, deshalb
						ändern sich jetzt beide Sammlungen. Deine abgegebenen Exemplare werden samt Notizen und Fotos
						entfernt.
					</p>
				{:else}
					<p>
						Das lässt sich nicht zurücknehmen. Danach kann keine Seite den Tausch mehr abbrechen.
						Sobald auch {trade.partner.display_name} bestätigt hat, ändern sich beide Sammlungen. Deine
						abgegebenen Exemplare werden dann samt Notizen und Fotos entfernt.
					</p>
				{/if}
			</ConfirmDialog>
		{/if}
	{/if}
</div>

<style>
	.trade-workspace {
		display: grid;
		grid-template-columns: minmax(0, 1.46fr) minmax(0, 1fr);
		align-items: start;
		gap: 1.75rem;
	}
	.deal {
		border: 1px solid var(--glass-border);
		border-radius: 0.875rem;
		background: var(--surface-raised);
		padding: clamp(1rem, 2vw, 1.75rem);
	}
	.confirm {
		filter: brightness(0) invert(1);
	}
	@media (width<58rem) {
		.trade-workspace {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.5rem;
		}
	}
</style>
