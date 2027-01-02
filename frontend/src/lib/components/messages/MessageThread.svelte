<script lang="ts">
	import { untrack } from 'svelte';
	import {
		fetchMessages,
		markThreadRead,
		sendMessage,
		type TradeMessage
	} from '#lib/api/messages.js';
	import { errorMessage, isNotFound } from '#lib/errors/index.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	interface Props {
		threadId: number;
		/** The thread does not exist, or it belongs to other members. */
		onmissing?: (id: number) => void;
		ontrade?: (tradeId: number, id: number) => void;
	}

	let { threadId, onmissing, ontrade }: Props = $props();

	let messages = $state<TradeMessage[]>([]);
	let content = $state('');
	let loading = $state(true);
	/** Without the history nobody knows whether the thread exists and takes new messages. */
	let loaded = $state(false);
	let loadingOlder = $state(false);
	let sending = $state(false);
	let error = $state<string | null>(null);
	let announcement = $state('');
	let nextBeforeId = $state<number | null>(null);
	const contentLength = $derived(Array.from(content).length);

	function mergeMessages(...pages: TradeMessage[][]): TradeMessage[] {
		const byId: Record<string, TradeMessage> = {};
		for (const page of pages) {
			for (const message of page) byId[String(message.id)] = message;
		}
		return Object.values(byId).sort((first, second) => first.id - second.id);
	}

	async function markLatestIncomingRead(candidates: TradeMessage[]) {
		const lastIncoming = [...candidates]
			.reverse()
			.find((message) => !message.is_mine && message.read_at === null);
		if (!lastIncoming) return;
		await markThreadRead(threadId, lastIncoming.id);
		const readAt = new Date().toISOString();
		messages = messages.map((message) =>
			!message.is_mine && message.id <= lastIncoming.id && message.read_at === null
				? { ...message, read_at: readAt }
				: message
		);
	}

	async function load(silent = false) {
		const id = threadId;
		if (!silent) loading = true;
		try {
			const result = await fetchMessages(id, { limit: 100 });
			if (loaded) {
				messages = mergeMessages(messages, result.data);
			} else {
				messages = result.data;
				nextBeforeId = result.next_before_id;
				loaded = true;
				ontrade?.(result.trade_id, id);
			}
			await markLatestIncomingRead(result.data);
			error = null;
		} catch (cause) {
			if (!loaded && isNotFound(cause)) onmissing?.(id);
			if (!silent) {
				error = errorMessage(cause, 'Die Nachrichten konnten nicht geladen werden.');
			}
		} finally {
			if (!silent) loading = false;
		}
	}

	async function loadOlder() {
		if (nextBeforeId === null || loadingOlder) return;
		loadingOlder = true;
		error = null;
		try {
			const result = await fetchMessages(threadId, { before_id: nextBeforeId, limit: 100 });
			messages = mergeMessages(result.data, messages);
			nextBeforeId = result.next_before_id;
			await markLatestIncomingRead(result.data);
		} catch (cause) {
			error = errorMessage(cause, 'Ältere Nachrichten konnten nicht geladen werden.');
		} finally {
			loadingOlder = false;
		}
	}

	$effect(() => {
		void threadId;
		untrack(() => void load());
		const interval = window.setInterval(() => {
			if (!document.hidden) void load(true);
		}, 10_000);
		return () => window.clearInterval(interval);
	});

	async function submit() {
		const trimmed = content.trim();
		if (!trimmed || Array.from(trimmed).length > 4000 || sending) return;
		sending = true;
		error = null;
		try {
			const message = await sendMessage(threadId, trimmed);
			if (!messages.some((candidate) => candidate.id === message.id))
				messages = [...messages, message];
			content = '';
			announcement = 'Nachricht gesendet.';
		} catch (cause) {
			error = errorMessage(cause, 'Die Nachricht konnte nicht gesendet werden.');
		} finally {
			sending = false;
		}
	}
</script>

<section
	class="rounded-xl border border-[var(--glass-border)] bg-[var(--surface-raised)]"
	data-testid="message-thread"
	aria-label="Nachrichtenverlauf"
>
	<div class="max-h-[28rem] space-y-3 overflow-y-auto p-4" aria-live="polite">
		{#if loading}
			<p class="text-sm" data-testid="messages-loading">Nachrichten werden geladen …</p>
		{:else if !loaded}
			<div class="py-4 text-center text-sm">
				<p role="alert" style="color: var(--color-error-foreground);">{error}</p>
				<button type="button" class="mt-2 cursor-pointer py-1 underline" onclick={() => load()}>
					Erneut versuchen
				</button>
			</div>
		{:else if messages.length === 0}
			<p class="py-8 text-center text-sm" style="color: var(--text-secondary);">
				Noch keine Nachrichten. Beginne die Abstimmung zum Tausch.
			</p>
		{:else}
			{#if nextBeforeId !== null}
				<div class="text-center">
					<button
						type="button"
						disabled={loadingOlder}
						onclick={loadOlder}
						class="cursor-pointer text-sm underline disabled:cursor-wait disabled:opacity-60"
					>
						{loadingOlder ? 'Ältere Nachrichten werden geladen …' : 'Ältere Nachrichten laden'}
					</button>
				</div>
			{/if}
			{#each messages as message (message.id)}
				<div class:ml-auto={message.is_mine} class="max-w-[85%] sm:max-w-[70%]">
					<div
						class="rounded-xl px-4 py-3 text-sm break-words whitespace-pre-wrap"
						style={message.is_mine
							? 'background: var(--outgoing-message); color: white;'
							: 'background: var(--paper);border:1px solid var(--glass-border);'}
					>
						{message.content}
					</div>
					<p class="mt-1 text-xs" style="color: var(--text-tertiary);">
						{parseApiTimestamp(message.created_at).toLocaleString('de-DE')}
						{#if message.is_mine}
							· {message.read_at ? 'Gelesen' : 'Gesendet'}{/if}
					</p>
				</div>
			{/each}
		{/if}
	</div>

	{#if loaded}
		<form
			class="border-t p-4"
			style="border-color: var(--glass-border);"
			onsubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<label for="message-{threadId}" class="mb-2 block text-sm font-semibold">Nachricht</label>
			<textarea
				id="message-{threadId}"
				bind:value={content}
				rows="3"
				class="input w-full resize-y p-3 text-sm"
				placeholder="Versand, Zustand oder andere Details abstimmen …"></textarea>
			<div class="mt-2 flex items-center justify-between gap-3">
				<span class="text-xs" style="color: var(--text-tertiary);">{contentLength}/4000</span>
				<button
					type="submit"
					disabled={sending || content.trim().length === 0 || contentLength > 4000}
					class="public-action disabled:cursor-not-allowed"
				>
					{sending ? 'Wird gesendet …' : 'Senden'}
				</button>
			</div>
			{#if error}<p class="mt-2 text-sm" role="alert" style="color: var(--color-error-foreground);">
					{error}
				</p>{/if}
		</form>
	{/if}
	<p class="sr-only" aria-live="polite">{announcement}</p>
</section>
