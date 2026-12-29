<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import MessageThread from '#lib/components/messages/MessageThread.svelte';
	import PageNotice from '#lib/components/ui/PageNotice.svelte';
	import { isPossibleId } from '#lib/utils/route-id.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	const threadId = $derived(Number(page.params.id));
	let missingId = $state<number | null>(null);
	const notFound = $derived(!isPossibleId(threadId) || missingId === threadId);
	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) requireSignIn();
	});
</script>

<svelte:head>
	<title>{notFound ? 'Unterhaltung nicht gefunden' : 'Unterhaltung'} – LILLY</title>
</svelte:head>
<div class="mx-auto max-w-4xl px-4 py-8 sm:px-6">
	<a href={resolve('messages')} class="link text-sm">← Zurück zu Nachrichten</a>

	{#if auth.isAuthenticated && notFound}
		<div class="mt-6">
			<PageNotice
				heading="Unterhaltung nicht gefunden"
				text="Diese Unterhaltung gibt es nicht, oder du bist nicht daran beteiligt."
				testid="thread-not-found"
			/>
		</div>
	{:else}
		<h1 class="mb-5 mt-3 text-2xl font-bold">Unterhaltung</h1>
		{#if auth.isLoading}
			<p data-testid="message-auth-loading">Anmeldung wird geprüft …</p>
		{:else if auth.isAuthenticated}
			<!-- Another thread must not take over what was typed for this one. -->
			{#key threadId}
				<MessageThread {threadId} onmissing={() => (missingId = threadId)} />
			{/key}
		{/if}
	{/if}
</div>
