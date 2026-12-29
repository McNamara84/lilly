<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { fetchAuthOptions } from '#lib/api/auth.js';
	import {
		fetchReauthenticationOptions,
		type ReauthenticationOptions
	} from '#lib/api/collection-transfer.js';
	import {
		deletePasskey,
		fetchPasskeys,
		renamePasskey,
		revokeOtherSessions,
		type Passkey,
		type PasskeyList
	} from '#lib/api/passkeys.js';
	import ReauthenticationForm from '#lib/components/auth/ReauthenticationForm.svelte';
	import TwoFactorSettings from '#lib/components/auth/TwoFactorSettings.svelte';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { passkeysSupported } from '#lib/passkeys/browser.js';
	import { addPasskey } from '#lib/passkeys/ceremonies.js';
	import { errorMessage } from '#lib/errors/index.js';
	import { PasskeyCancelled } from '#lib/passkeys/errors.js';
	import { getAuthState } from '#lib/stores/auth.svelte.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const NAME_MAX = 80;

	const auth = getAuthState();
	const offline = getOfflineStatus();
	let list = $state<PasskeyList | null>(null);
	let reauthentication = $state<ReauthenticationOptions | null>(null);
	let enabled = $state(true);
	let supported = $state(true);
	let loading = $state(true);
	let busy = $state(false);
	let adding = $state(false);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let newName = $state('');
	let renaming = $state<{ id: number; name: string } | null>(null);
	let removing = $state<Passkey | null>(null);
	let removeDialog = $state<HTMLDialogElement>();
	let heading = $state<HTMLHeadingElement>();
	let initialized = false;
	let disposed = false;

	const unavailable = $derived(auth.isOfflineSession || !offline.online);
	const confirmed = $derived(reauthentication?.recent_authentication === true);
	const limitReached = $derived(list !== null && list.passkeys.length >= list.max_passkeys);
	const singlePasskey = $derived(list?.passkeys.length === 1);
	const onlyMethod = $derived(
		list !== null && list.passkeys.length === 1 && !list.other_sign_in_method
	);
	const date = (value: string) =>
		parseApiTimestamp(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

	onMount(() => {
		supported = passkeysSupported();
	});
	onDestroy(() => {
		disposed = true;
	});
	$effect(() => {
		if (auth.isLoading) return;
		if (!auth.isAuthenticated) requireSignIn();
		else if (!initialized && !unavailable) {
			initialized = true;
			void load();
		} else if (unavailable) loading = false;
	});

	async function load() {
		loading = true;
		error = null;
		try {
			const [passkeys, options, authOptions] = await Promise.all([
				fetchPasskeys(),
				fetchReauthenticationOptions(),
				fetchAuthOptions()
			]);
			if (disposed) return;
			list = passkeys;
			reauthentication = options;
			enabled = authOptions.passkeys;
		} catch (cause) {
			if (!disposed) error = errorMessage(cause, 'Das hat nicht geklappt.');
		} finally {
			if (!disposed) loading = false;
		}
	}

	/** Run one change. Afterwards the list shows what the server has stored. */
	async function change(action: () => Promise<string>) {
		busy = true;
		error = null;
		notice = null;
		try {
			const message = await action();
			if (disposed) return;
			notice = message;
			list = await fetchPasskeys();
		} catch (cause) {
			if (disposed) return;
			if (cause instanceof PasskeyCancelled) {
				notice = 'Der Vorgang wurde abgebrochen. Es wurde kein Passkey angelegt.';
				return;
			}
			if ((cause as { code?: string } | null)?.code === 'RECENT_AUTH_REQUIRED') askForSignIn();
			error = errorMessage(cause, 'Das hat nicht geklappt.');
		} finally {
			if (!disposed) busy = false;
		}
	}

	function askForSignIn() {
		if (reauthentication) reauthentication = { ...reauthentication, recent_authentication: false };
	}

	/** The confirmation of the sign-in asks for a code only while the second factor is active. */
	async function refreshReauthentication() {
		const options = await fetchReauthenticationOptions().catch(() => null);
		if (options && !disposed) reauthentication = options;
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		adding = true;
		await change(async () => {
			const passkey = await addPasskey(newName.trim());
			newName = '';
			return `„${passkey.name}“ wurde hinzugefügt. Du kannst dich ab sofort damit anmelden.`;
		});
		adding = false;
	}

	async function rename(event: SubmitEvent) {
		event.preventDefault();
		const target = renaming;
		if (!target) return;
		let renamed = false;
		await change(async () => {
			const passkey = await renamePasskey(target.id, target.name.trim());
			renamed = true;
			return `Der Passkey heißt jetzt „${passkey.name}“.`;
		});
		// Only now is the button enabled again and can take the focus.
		if (renamed) await stopRenaming();
	}

	async function startRenaming(passkey: Passkey) {
		renaming = { id: passkey.id, name: passkey.name };
		await tick();
		document.getElementById(`passkey-name-${passkey.id}`)?.focus();
	}

	/** Return the focus to the button that opened the form. */
	async function stopRenaming() {
		const id = renaming?.id;
		renaming = null;
		await tick();
		document.getElementById(`passkey-rename-${id}`)?.focus();
	}

	function askRemoval(passkey: Passkey) {
		removing = passkey;
		removeDialog?.showModal();
	}

	async function remove() {
		const target = removing;
		if (!target) return;
		removeDialog?.close();
		await change(async () => {
			await deletePasskey(target.id);
			return `„${target.name}“ wurde entfernt. Lösche den Eintrag auch auf dem Gerät oder im Passwortmanager. Ist das Gerät verloren gegangen, beende zusätzlich alle anderen Sitzungen.`;
		});
		// The removed row held the focus.
		heading?.focus();
	}

	const revoke = () =>
		change(async () => {
			await revokeOtherSessions();
			return 'Alle anderen Sitzungen wurden beendet. Dieses Gerät bleibt angemeldet.';
		});

	async function reauthenticated() {
		await load();
		if (!disposed && !error) notice = 'Deine Anmeldung ist bestätigt.';
	}
</script>

<svelte:head><title>Anmeldung und Sicherheit – LILLY</title></svelte:head>

<div class="mx-auto max-w-3xl space-y-6 px-4 py-8" style="color: var(--text-primary);">
	<a href={resolve('profile')} class="text-sm underline">Zum Profil</a>
	<h1 class="text-2xl font-bold">Anmeldung und Sicherheit</h1>
	<p>
		Mit einem Passkey meldest du dich ohne Passwort an. Dein Gerät bestätigt dich per Fingerabdruck,
		Gesicht, PIN oder Sicherheitsschlüssel. LILLY erhält dabei keine biometrischen Daten.
	</p>

	{#if unavailable}
		<p role="status" class="glass-elevated rounded-xl p-4" data-testid="security-offline">
			Diese Einstellungen benötigen eine Internetverbindung.
		</p>
	{/if}
	<div aria-live="polite" class="space-y-4 empty:hidden">
		{#if error}
			<div role="alert" class="glass-elevated rounded-xl p-4" data-testid="security-error">
				<p>{error}</p>
				{#if !list}
					<button
						type="button"
						class="btn variant-soft mt-3"
						disabled={loading || unavailable}
						onclick={load}
						data-testid="security-retry"
					>
						Erneut versuchen
					</button>
				{/if}
			</div>
		{/if}
		{#if notice}
			<p class="glass-elevated rounded-xl p-4" data-testid="security-notice">{notice}</p>
		{/if}
	</div>

	{#if reauthentication && !confirmed}
		<ReauthenticationForm
			id="security"
			description="Zum Hinzufügen und Entfernen von Passkeys und zum Ändern der Zwei-Faktor-Anmeldung benötigst du eine höchstens zehn Minuten alte Anmeldung."
			methods={reauthentication}
			returnPage="account/security"
			disabled={unavailable}
			bind:busy
			onstart={() => {
				error = null;
				notice = null;
			}}
			onconfirmed={reauthenticated}
			onerror={(message) => (error = message)}
		/>
	{/if}

	<section
		class="glass-elevated space-y-4 rounded-xl p-6"
		aria-labelledby="passkeys-heading"
		aria-busy={loading}
	>
		<h2
			id="passkeys-heading"
			class="text-lg font-semibold"
			tabindex="-1"
			style="outline: none;"
			bind:this={heading}
		>
			Deine Passkeys
		</h2>
		{#if loading}
			<p role="status">Passkeys werden geladen …</p>
		{:else if list}
			<p class="text-sm" style="color: var(--text-secondary);">
				Viele Passwortmanager übertragen Passkeys auf mehrere Geräte. Ein Eintrag steht deshalb
				nicht unbedingt für genau ein Gerät. Entfernst du ihn hier, bleibt er auf dem Gerät oder im
				Passwortmanager gespeichert, funktioniert bei LILLY aber nicht mehr.
			</p>
			{#if list.passkeys.length === 0}
				<p data-testid="passkeys-empty">Du hast noch keinen Passkey angelegt.</p>
			{:else}
				<ul class="space-y-3" data-testid="passkey-list">
					{#each list.passkeys as passkey (passkey.id)}
						<li
							class="space-y-3 rounded-lg p-4"
							style="background: var(--surface-raised);"
							data-testid="passkey-item"
						>
							{#if renaming?.id === passkey.id}
								<form class="space-y-3" onsubmit={rename}>
									<label for="passkey-name-{passkey.id}" class="block text-sm font-medium">
										Neuer Name
									</label>
									<input
										id="passkey-name-{passkey.id}"
										class="input w-full"
										type="text"
										autocomplete="off"
										maxlength={NAME_MAX}
										required
										bind:value={renaming.name}
										disabled={busy}
										data-testid="passkey-rename-input"
									/>
									<div class="flex flex-wrap gap-3">
										<button
											type="submit"
											class="btn variant-filled"
											disabled={busy || unavailable || !renaming.name.trim()}
											data-testid="passkey-rename-save"
										>
											Speichern
										</button>
										<button
											type="button"
											class="btn variant-soft"
											disabled={busy}
											onclick={stopRenaming}
										>
											Abbrechen
										</button>
									</div>
								</form>
							{:else}
								<div>
									<p class="font-semibold break-words" data-testid="passkey-name">{passkey.name}</p>
									<p class="text-sm" style="color: var(--text-secondary);">
										Angelegt am {date(passkey.created_at)} ·
										{passkey.last_used_at
											? `Zuletzt verwendet am ${date(passkey.last_used_at)}`
											: 'Noch nicht verwendet'}
									</p>
								</div>
								<div class="flex flex-wrap gap-3">
									<button
										id="passkey-rename-{passkey.id}"
										type="button"
										class="btn variant-soft"
										disabled={busy || unavailable}
										onclick={() => startRenaming(passkey)}
										aria-label="„{passkey.name}“ umbenennen"
										data-testid="passkey-rename"
									>
										Umbenennen
									</button>
									<button
										type="button"
										class="btn variant-soft"
										disabled={busy || unavailable || !confirmed || onlyMethod}
										onclick={() => askRemoval(passkey)}
										aria-label="„{passkey.name}“ entfernen"
										aria-describedby={onlyMethod ? 'passkey-only-method' : undefined}
										data-testid="passkey-remove"
									>
										Entfernen
									</button>
								</div>
							{/if}
						</li>
					{/each}
				</ul>
				{#if onlyMethod}
					<p id="passkey-only-method" class="text-sm" data-testid="passkey-only-method">
						Dieser Passkey ist deine einzige Anmeldemöglichkeit und kann deshalb nicht entfernt
						werden. Lege am besten einen zweiten auf einem anderen Gerät an.
					</p>
				{:else if singlePasskey}
					<p class="text-sm" data-testid="passkey-second-hint">
						Tipp: Mit einem zweiten Passkey auf einem anderen Gerät kommst du auch nach einem
						Verlust noch bequem in dein Konto.
					</p>
				{/if}
			{/if}

			{#if !enabled}
				<p role="status" data-testid="passkeys-disabled">
					Passkeys sind auf diesem Server nicht eingerichtet. Du kannst derzeit keine hinzufügen.
				</p>
			{:else if !supported}
				<p role="status" data-testid="passkey-unsupported">
					Dieser Browser unterstützt keine Passkeys. Öffne LILLY in einem aktuellen Browser, um
					einen hinzuzufügen.
				</p>
			{:else if limitReached}
				<p role="status" data-testid="passkey-limit">
					Du hast die Höchstzahl von {list.max_passkeys} Passkeys erreicht. Entferne zuerst einen, den
					du nicht mehr brauchst.
				</p>
			{:else}
				<form class="space-y-3" onsubmit={add} data-testid="passkey-add-form">
					<label for="passkey-new-name" class="block text-sm font-medium">
						Name für einen neuen Passkey (optional)
					</label>
					<input
						id="passkey-new-name"
						class="input w-full"
						type="text"
						autocomplete="off"
						maxlength={NAME_MAX}
						placeholder="z. B. Mein Handy"
						bind:value={newName}
						disabled={busy}
						data-testid="passkey-new-name"
					/>
					<button
						type="submit"
						class="btn variant-filled"
						disabled={busy || unavailable || !confirmed}
						data-testid="passkey-add"
					>
						{adding ? 'Warte auf Passkey …' : 'Passkey hinzufügen'}
					</button>
				</form>
			{/if}
		{/if}
	</section>

	{#if auth.isAuthenticated}
		<TwoFactorSettings
			{confirmed}
			{unavailable}
			onreauthenticate={askForSignIn}
			onchanged={refreshReauthentication}
		/>
	{/if}

	<section class="glass-elevated space-y-4 rounded-xl p-6" aria-labelledby="sessions-heading">
		<h2 id="sessions-heading" class="text-lg font-semibold">Andere Sitzungen</h2>
		<p>
			Beende alle Anmeldungen auf anderen Geräten, zum Beispiel nach einem Verlust. Dieses Gerät
			bleibt angemeldet. Ein laufender Datenexport muss danach neu angefordert werden.
		</p>
		<button
			type="button"
			class="btn variant-soft"
			disabled={busy || loading || unavailable}
			onclick={revoke}
			data-testid="revoke-sessions"
		>
			Alle anderen Sitzungen beenden
		</button>
	</section>

	<section class="glass-elevated space-y-3 rounded-xl p-6" aria-labelledby="recovery-heading">
		<h2 id="recovery-heading" class="text-lg font-semibold">Wenn ein Gerät verloren geht</h2>
		<p>
			Melde dich mit einem anderen Passkey oder auf deinem bisherigen Weg an und entferne hier den
			verlorenen Passkey. Kommst du nicht mehr in dein Konto, fordere auf der Anmeldeseite unter
			„Passwort vergessen?“ einen Link an deine E-Mail-Adresse an.
		</p>
		<p>
			Ist die Zwei-Faktor-Anmeldung eingeschaltet und deine Authenticator-App verloren, nutze einen
			deiner Wiederherstellungscodes. Ein neues Passwort allein schaltet sie nicht aus.
		</p>
	</section>
</div>

<dialog
	bind:this={removeDialog}
	class="glass-elevated m-auto w-[min(92vw,32rem)] rounded-xl p-6 backdrop:bg-black/60"
	aria-labelledby="passkey-remove-heading"
	onclose={() => (removing = null)}
	data-testid="passkey-remove-dialog"
>
	<h2 id="passkey-remove-heading" class="text-xl font-bold">Passkey entfernen?</h2>
	<p class="mt-3 break-words">
		Mit „{removing?.name}“ kannst du dich danach nicht mehr bei LILLY anmelden. Das lässt sich nicht
		rückgängig machen.
	</p>
	<div class="mt-5 flex flex-wrap justify-end gap-3">
		<button type="button" class="btn variant-soft" onclick={() => removeDialog?.close()}>
			Abbrechen
		</button>
		<button
			type="button"
			class="btn variant-filled"
			onclick={remove}
			data-testid="passkey-remove-confirm"
		>
			Entfernen
		</button>
	</div>
</dialog>
