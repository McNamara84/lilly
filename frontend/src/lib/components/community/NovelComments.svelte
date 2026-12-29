<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { page as currentPage } from '$app/state';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import {
		createNovelComment,
		deleteNovelComment,
		fetchNovelComments,
		moderateNovelComment,
		updateNovelComment,
		type NovelComment
	} from '#lib/api/novel-reviews.js';
	import {
		MAX_COMMENT_LENGTH,
		commentProblem,
		countCommentCharacters
	} from '#lib/community/comments.js';
	import MemberAvatar from './MemberAvatar.svelte';
	import { reportComment } from '#lib/api/reports.js';
	import ReportDialog from '#lib/components/reports/ReportDialog.svelte';
	import { COMMENT_REASONS } from '#lib/reports/reasons.js';
	import PageNavigation from '#lib/components/navigation/PageNavigation.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { withReturnPath } from '#lib/utils/sign-in-return.js';

	const PER_PAGE = 20;

	interface Props {
		novel_id: number;
		/** Names the novel in the heading if the page shows several. */
		title?: string | null;
	}

	/** Mount one instance per novel. */
	let { novel_id, title = null }: Props = $props();

	const auth = getAuthState();
	const offline = getOfflineStatus();

	let comments = $state<NovelComment[] | null>(null);
	let total = $state(0);
	let page = $state(1);
	let loading = $state(false);
	let loadError = $state<string | null>(null);
	let request = 0;

	let draft = $state('');
	let edit = $state<{ id: number; content: string } | null>(null);
	let pending = $state(false);
	let message = $state('');
	let error = $state<string | null>(null);
	// Kept after a failure, so that a repeated attempt cannot publish the same text twice.
	let attempt: { content: string; key: string } | null = null;
	let heading: HTMLHeadingElement | undefined;
	let reporting = $state<number | null>(null);
	const reported = new SvelteSet<number>();

	const isAdmin = $derived(auth.user?.role === 'admin');
	const signInAddress = $derived(
		withReturnPath('login', currentPage.url.pathname + currentPage.url.search)
	);
	const totalPages = $derived(Math.max(1, Math.ceil(total / PER_PAGE)));

	async function load(target: number) {
		const current = ++request;
		loading = true;
		loadError = null;
		const fetchPage = (number: number) =>
			fetchNovelComments(novel_id, number, PER_PAGE, auth.isAuthenticated);
		try {
			let result = await fetchPage(target);
			// The last comment of a page may have been removed in the meantime.
			if (result.data.length === 0 && result.total > 0) {
				result = await fetchPage(Math.ceil(result.total / PER_PAGE));
			}
			if (current !== request) return;
			comments = result.data;
			total = result.total;
			page = result.page;
		} catch {
			if (current === request) loadError = 'Kommentare konnten nicht geladen werden.';
		} finally {
			if (current === request) loading = false;
		}
	}

	$effect(() => {
		// Which comments can be changed depends on the session.
		void auth.isAuthenticated;
		if (offline.online) void load(untrack(() => page));
	});

	async function run(action: () => Promise<unknown>, target: number, done: string, failed: string) {
		if (pending) return;
		pending = true;
		error = null;
		message = '';
		try {
			await action();
			message = done;
		} catch {
			error = failed;
			return;
		} finally {
			pending = false;
		}
		await load(target);
	}

	async function publish(event: SubmitEvent) {
		event.preventDefault();
		const content = draft.trim();
		message = '';
		error = commentProblem(content);
		if (error) return;
		if (attempt?.content !== content) attempt = { content, key: crypto.randomUUID() };
		const { key } = attempt;
		await run(
			async () => {
				await createNovelComment(novel_id, content, key);
				// Keep what was typed while the request was running.
				if (draft.trim() === content) draft = '';
				attempt = null;
			},
			1,
			'Kommentar veröffentlicht.',
			'Kommentar konnte nicht veröffentlicht werden. Dein Text bleibt erhalten.'
		);
	}

	async function closeEdit(commentId: number) {
		edit = null;
		await tick();
		document.getElementById(`edit-comment-${commentId}-button`)?.focus();
	}

	async function saveEdit(event: SubmitEvent) {
		event.preventDefault();
		if (!edit) return;
		const { id, content } = edit;
		message = '';
		error = commentProblem(content);
		if (error) return;
		await run(
			async () => {
				await updateNovelComment(id, content.trim());
				await closeEdit(id);
			},
			page,
			'Kommentar geändert.',
			'Kommentar konnte nicht geändert werden. Dein Text bleibt erhalten.'
		);
	}

	async function remove(comment: NovelComment) {
		if (!window.confirm('Diesen Kommentar endgültig löschen?')) return;
		await run(
			async () => {
				await (comment.is_mine ? deleteNovelComment : moderateNovelComment)(comment.id);
				// The button that had the focus disappears together with the comment.
				heading?.focus();
			},
			page,
			'Kommentar gelöscht.',
			'Kommentar konnte nicht gelöscht werden.'
		);
	}

	async function closeReport(commentId: number) {
		reporting = null;
		await tick();
		document.getElementById(`report-comment-${commentId}`)?.focus();
	}

	function formatTime(value: string): string {
		return parseApiTimestamp(value).toLocaleString('de-DE', {
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	}
</script>

{#snippet lengthHint(id: string, content: string)}
	<p {id} class="mt-1 text-xs" style="color: var(--text-secondary);">
		{countCommentCharacters(content)}/{MAX_COMMENT_LENGTH} Zeichen
	</p>
{/snippet}

<section
	class="glass-elevated mb-6 rounded-lg p-6"
	aria-labelledby="novel-comments-{novel_id}-heading"
	data-testid="novel-comments"
>
	<h2
		id="novel-comments-{novel_id}-heading"
		bind:this={heading}
		tabindex="-1"
		class="mb-3 text-lg font-semibold"
		style="color: var(--text-primary);"
	>
		Kommentare{title ? ` zu „${title}“` : ''}{comments && total > 0 ? ` (${total})` : ''}
	</h2>

	{#if !offline.online}
		<p class="text-sm" style="color: var(--text-secondary);">
			Kommentare benötigen eine Internetverbindung.
		</p>
	{:else if auth.isAuthenticated}
		<form class="mb-6" onsubmit={publish} novalidate>
			<label for="novel-comment-{novel_id}" class="mb-1 block text-sm font-medium">
				Dein Kommentar
			</label>
			<textarea
				id="novel-comment-{novel_id}"
				bind:value={draft}
				rows="3"
				aria-describedby="novel-comment-{novel_id}-hint novel-comment-{novel_id}-length"
				class="w-full resize-y rounded-lg p-3 text-sm"
				style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
				data-testid="comment-input"></textarea>
			{@render lengthHint(`novel-comment-${novel_id}-length`, draft)}
			<p
				id="novel-comment-{novel_id}-hint"
				class="mt-1 text-xs"
				style="color: var(--text-secondary);"
			>
				Alle können deinen Kommentar lesen. Dein Name steht nur dabei, wenn dein Profil öffentlich
				ist.
			</p>
			<button
				type="submit"
				disabled={pending}
				class="mt-3 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
				style="background: var(--color-brand-500); color: #000;"
				data-testid="publish-comment"
			>
				Kommentar veröffentlichen
			</button>
		</form>
	{:else}
		<p class="mb-4 text-sm" style="color: var(--text-secondary);">
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- withReturnPath resolves the route -->
			<a class="underline" href={signInAddress}>Melde dich an</a>, um den Roman zu bewerten oder zu
			kommentieren.
		</p>
	{/if}

	<p class="text-sm" role="status" data-testid="comment-message">{message}</p>
	{#if error}
		<p class="text-sm" role="alert" style="color: var(--color-error-foreground);">{error}</p>
	{/if}

	{#if loadError}
		<p class="text-sm" role="alert" style="color: var(--color-error-foreground);">
			{loadError}
			<button type="button" class="cursor-pointer underline" onclick={() => load(page)}>
				Erneut versuchen
			</button>
		</p>
	{:else if comments === null}
		{#if offline.online}
			<p class="text-sm" style="color: var(--text-secondary);">Kommentare werden geladen …</p>
		{/if}
	{:else if comments.length === 0}
		<p class="text-sm" style="color: var(--text-secondary);" data-testid="no-comments">
			Noch keine Kommentare.
		</p>
	{/if}

	{#if comments && comments.length > 0}
		<ul class="mt-2 space-y-5" aria-busy={loading}>
			{#each comments as comment (comment.id)}
				<li class="flex gap-3" data-testid="novel-comment">
					<MemberAvatar
						name={comment.author?.display_name ?? '?'}
						src={comment.author?.avatar_url ?? null}
					/>
					<div class="min-w-0 flex-1">
						<p class="text-sm">
							<span class="font-semibold" data-testid="comment-author">
								{#if comment.author}
									<a class="underline" href={resolve(`users/${comment.author.id}`)}>
										{comment.author.display_name}
									</a>
								{:else}
									Mitglied mit privatem Profil
								{/if}
							</span>
							{#if comment.is_mine}
								<span style="color: var(--text-secondary);">(du)</span>
							{/if}
						</p>
						<p class="text-xs" style="color: var(--text-secondary);">
							<time datetime={parseApiTimestamp(comment.created_at).toISOString()}>
								{formatTime(comment.created_at)}
							</time>
							{#if comment.edited_at}
								· bearbeitet am {formatTime(comment.edited_at)}
							{/if}
						</p>

						{#if edit?.id === comment.id}
							<form class="mt-2" onsubmit={saveEdit} novalidate>
								<label for="edit-comment-{comment.id}" class="mb-1 block text-sm font-medium">
									Kommentar bearbeiten
								</label>
								<textarea
									id="edit-comment-{comment.id}"
									bind:value={edit.content}
									{@attach (textarea) => textarea.focus()}
									rows="3"
									aria-describedby="edit-comment-{comment.id}-length"
									class="w-full resize-y rounded-lg p-3 text-sm"
									style="background: var(--glass); border: 1px solid var(--text-tertiary); color: var(--text-primary);"
									data-testid="edit-comment-input"></textarea>
								{@render lengthHint(`edit-comment-${comment.id}-length`, edit.content)}
								<div class="mt-2 flex flex-wrap gap-4 text-sm">
									<button
										type="submit"
										disabled={pending}
										class="cursor-pointer font-semibold underline disabled:opacity-50"
										data-testid="save-comment"
									>
										Änderung speichern
									</button>
									<button
										type="button"
										class="cursor-pointer underline"
										onclick={() => closeEdit(comment.id)}
									>
										Abbrechen
									</button>
								</div>
							</form>
						{:else}
							<p
								class="mt-1 text-sm break-words whitespace-pre-wrap"
								style="color: var(--text-primary);"
								data-testid="comment-content"
							>
								{comment.content}
							</p>
							{#if offline.online && auth.isAuthenticated}
								<div
									class="mt-2 flex flex-wrap items-center gap-4 text-xs"
									style="color: var(--text-secondary);"
								>
									{#if comment.is_mine}
										<button
											type="button"
											id="edit-comment-{comment.id}-button"
											class="cursor-pointer underline"
											onclick={() => (edit = { id: comment.id, content: comment.content })}
											data-testid="edit-comment"
										>
											Bearbeiten
										</button>
									{/if}
									{#if comment.is_mine || isAdmin}
										<button
											type="button"
											class="cursor-pointer underline"
											onclick={() => remove(comment)}
											data-testid="delete-comment"
										>
											{comment.is_mine ? 'Löschen' : 'Als Admin entfernen'}
										</button>
									{:else if reported.has(comment.id)}
										<span
											id="report-comment-{comment.id}"
											tabindex="-1"
											data-testid="comment-reported"
										>
											Gemeldet
										</span>
									{:else}
										<button
											type="button"
											id="report-comment-{comment.id}"
											class="cursor-pointer underline"
											aria-haspopup="dialog"
											onclick={() => (reporting = comment.id)}
											data-testid="report-comment"
										>
											Melden
										</button>
									{/if}
								</div>
							{/if}
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		<PageNavigation
			{page}
			total_pages={totalPages}
			{loading}
			onselect={load}
			testid="comment-pagination"
		/>
	{/if}
</section>

{#if reporting !== null}
	{@const commentId = reporting}
	<ReportDialog
		heading="Kommentar melden"
		hint="Admins prüfen den Kommentar. Bis dahin bleibt er sichtbar. Wer ihn geschrieben hat, erfährt nicht, dass du ihn gemeldet hast."
		done="Danke, deine Meldung ist angekommen. Wir prüfen den Kommentar. Eine Antwort bekommst du nicht."
		reasons={COMMENT_REASONS}
		send={async (reason, note) => {
			await reportComment(commentId, reason, note);
			reported.add(commentId);
		}}
		onclose={() => closeReport(commentId)}
	/>
{/if}
