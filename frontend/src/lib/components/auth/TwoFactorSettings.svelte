<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import {
		confirmTwoFactorSetup,
		disableTwoFactor,
		fetchTwoFactorStatus,
		renewRecoveryCodes,
		startTwoFactorSetup,
		type TwoFactorSetup,
		type TwoFactorStatus
	} from '#lib/api/two-factor.js';
	import TwoFactorCodeInput from '#lib/components/auth/TwoFactorCodeInput.svelte';
	import { errorMessage } from '#lib/errors/index.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';

	type Change = 'replace' | 'renew' | 'disable';

	const FEW_CODES = 3;
	const changes: Record<Change, { button: string; title: string; text: string; submit: string }> = {
		replace: {
			button: 'App oder Gerät wechseln',
			title: 'App oder Gerät wechseln',
			text: 'Bestätige zuerst mit der bisherigen App. Sie gilt weiter, bis du die neue bestätigt hast.',
			submit: 'Weiter'
		},
		renew: {
			button: 'Neue Wiederherstellungscodes',
			title: 'Neue Wiederherstellungscodes erstellen',
			text: 'Alle bisherigen Wiederherstellungscodes werden damit ungültig.',
			submit: 'Neue Codes erstellen'
		},
		disable: {
			button: 'Ausschalten',
			title: 'Zwei-Faktor-Anmeldung ausschalten',
			text: 'Danach reicht wieder dein Passwort allein. Die Wiederherstellungscodes werden gelöscht.',
			submit: 'Jetzt ausschalten'
		}
	};

	let {
		confirmed,
		unavailable,
		onreauthenticate,
		onchanged
	}: {
		/** Whether the sign-in is recent enough for changes. */
		confirmed: boolean;
		unavailable: boolean;
		onreauthenticate: () => void;
		onchanged: () => void;
	} = $props();

	let status = $state<TwoFactorStatus | null>(null);
	let setup = $state<TwoFactorSetup | null>(null);
	let recoveryCodes = $state<string[] | null>(null);
	let change = $state<Change | null>(null);
	let code = $state('');
	let codeInput = $state<HTMLInputElement>();
	let heading = $state<HTMLHeadingElement>();
	let codesHeading = $state<HTMLHeadingElement>();
	let busy = $state(false);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let loaded = false;
	let disposed = false;

	const locked = $derived(busy || unavailable || !confirmed);

	onDestroy(() => {
		disposed = true;
	});
	$effect(() => {
		if (unavailable || loaded) return;
		loaded = true;
		void load();
	});

	const load = () =>
		run(async () => {
			status = await fetchTwoFactorStatus();
		});

	/** Run one request and show its failure here, next to the controls that caused it. */
	async function run(action: () => Promise<void>) {
		busy = true;
		error = null;
		notice = null;
		try {
			await action();
		} catch (cause) {
			if (disposed) return;
			const failure = (cause as { code?: string } | null)?.code;
			if (failure === 'RECENT_AUTH_REQUIRED') onreauthenticate();
			if (failure === 'TWO_FACTOR_SETUP_INVALID') setup = null;
			error = errorMessage(cause, 'Das hat nicht geklappt.');
			code = '';
		} finally {
			busy = false;
		}
	}

	async function beginSetup(currentCode?: string) {
		setup = await startTwoFactorSetup(currentCode);
		change = null;
		code = '';
	}

	async function openSetup() {
		await run(() => beginSetup());
		await focusCode();
	}

	async function openChange(next: Change) {
		change = next;
		code = '';
		error = null;
		notice = null;
		await focusCode();
	}

	async function focusCode() {
		await tick();
		codeInput?.focus();
	}

	async function closeForm() {
		change = null;
		setup = null;
		code = '';
		error = null;
		await tick();
		heading?.focus();
	}

	async function showCodes(codes: string[]) {
		recoveryCodes = codes;
		status = await fetchTwoFactorStatus();
	}

	async function confirmSetup(event: SubmitEvent) {
		event.preventDefault();
		await run(async () => {
			const { recovery_codes } = await confirmTwoFactorSetup(code);
			setup = null;
			code = '';
			await showCodes(recovery_codes);
			onchanged();
		});
		if (recoveryCodes) await focusCodes();
		else await focusCode();
	}

	async function submitChange(event: SubmitEvent) {
		event.preventDefault();
		const current = change;
		let finished = false;
		await run(async () => {
			if (current === 'replace') await beginSetup(code);
			else if (current === 'renew') {
				const { recovery_codes } = await renewRecoveryCodes(code);
				change = null;
				code = '';
				await showCodes(recovery_codes);
			} else {
				await disableTwoFactor(code);
				change = null;
				code = '';
				status = await fetchTwoFactorStatus();
				notice = 'Die Zwei-Faktor-Anmeldung ist ausgeschaltet.';
				onchanged();
			}
			finished = true;
		});
		if (!finished || current === 'replace') await focusCode();
		else if (current === 'renew') await focusCodes();
		else heading?.focus();
	}

	async function focusCodes() {
		await tick();
		codesHeading?.focus();
	}

	async function copyCodes() {
		try {
			await navigator.clipboard.writeText((recoveryCodes ?? []).join('\n'));
			notice = 'Die Codes sind in der Zwischenablage. Füge sie jetzt an einem sicheren Ort ein.';
		} catch {
			notice = 'Kopieren ist hier nicht möglich. Bitte markiere die Codes und kopiere sie selbst.';
		}
	}

	async function dismissCodes() {
		recoveryCodes = null;
		notice = null;
		await tick();
		heading?.focus();
	}

	/** Groups of four are easier to type. Apps ignore the spaces. */
	const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;
	const date = (value: string) =>
		parseApiTimestamp(value).toLocaleDateString('de-DE', { dateStyle: 'medium' });
</script>

<section
	class="glass-elevated space-y-4 rounded-xl p-6"
	aria-labelledby="two-factor-heading"
	aria-busy={busy}
	data-testid="two-factor-settings"
>
	<h2
		id="two-factor-heading"
		class="text-lg font-semibold"
		tabindex="-1"
		style="outline: none;"
		bind:this={heading}
	>
		Zwei-Faktor-Anmeldung
	</h2>
	<p>
		Mit dieser freiwilligen Einstellung brauchst du zusätzlich zum Passwort einen Code aus einer
		Authenticator-App. Ein gestohlenes Passwort allein reicht dann nicht mehr. Für die Anmeldung mit
		Passkey, Google oder GitHub fragt LILLY keinen Code ab.
	</p>

	<div aria-live="polite" class="space-y-3 empty:hidden">
		{#if error}<p
				role="alert"
				style="color: var(--color-error-foreground);"
				data-testid="two-factor-error"
			>
				{error}
			</p>{/if}
		{#if notice}<p data-testid="two-factor-notice">{notice}</p>{/if}
	</div>

	{#if recoveryCodes}
		<div
			class="space-y-3 rounded-lg p-4"
			style="background: var(--surface-raised);"
			data-testid="recovery-codes"
		>
			<h3 class="font-semibold" tabindex="-1" style="outline: none;" bind:this={codesHeading}>
				Deine Wiederherstellungscodes
			</h3>
			<p>
				Speichere diese Codes jetzt, zum Beispiel in deinem Passwortmanager oder ausgedruckt. LILLY
				zeigt sie nur dieses eine Mal. Jeder Code ersetzt einmal die App. Ohne App und ohne Code
				kommst du mit deinem Passwort nicht mehr ins Konto.
			</p>
			<ul class="grid gap-2 font-mono sm:grid-cols-2" data-testid="recovery-code-list">
				{#each recoveryCodes as recoveryCode (recoveryCode)}<li>{recoveryCode}</li>{/each}
			</ul>
			<div class="flex flex-wrap gap-3">
				<button
					type="button"
					class="btn variant-soft"
					onclick={copyCodes}
					data-testid="recovery-codes-copy"
				>
					Codes kopieren
				</button>
				<button
					type="button"
					class="btn variant-filled"
					onclick={dismissCodes}
					data-testid="recovery-codes-saved"
				>
					Ich habe die Codes gespeichert
				</button>
			</div>
		</div>
	{:else if setup}
		<form class="space-y-4" onsubmit={confirmSetup} data-testid="two-factor-setup">
			<p>
				Scanne den QR-Code mit deiner Authenticator-App. Bist du gerade auf dem Handy, öffne ihn
				direkt in der App oder gib den Schlüssel dort von Hand ein.
			</p>
			<svg
				viewBox="0 0 {setup.qr_code.size} {setup.qr_code.size}"
				class="w-full max-w-56 rounded-lg"
				role="img"
				aria-label="QR-Code mit dem Schlüssel für deine Authenticator-App"
				shape-rendering="crispEdges"
			>
				<rect width="100%" height="100%" fill="#ffffff"></rect>
				<path d={setup.qr_code.path} fill="#000000"></path>
			</svg>
			<p>
				<!-- An app link, not a page of LILLY. -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a href={setup.otpauth_uri} class="underline" data-testid="two-factor-app-link">
					In der Authenticator-App öffnen
				</a>
			</p>
			<p>
				Schlüssel:
				<span class="font-mono break-words" data-testid="two-factor-secret">
					{grouped(setup.secret)}
				</span>
			</p>
			<TwoFactorCodeInput
				id="two-factor-setup-code"
				bind:value={code}
				bind:input={codeInput}
				disabled={busy}
				recovery={false}
			/>
			<div class="flex flex-wrap gap-3">
				<button
					type="submit"
					class="btn variant-filled"
					disabled={busy || unavailable || !code.trim()}
					data-testid="two-factor-confirm"
				>
					Code prüfen und einschalten
				</button>
				<button type="button" class="btn variant-soft" disabled={busy} onclick={closeForm}>
					Abbrechen
				</button>
			</div>
		</form>
	{:else if change}
		<form class="space-y-4" onsubmit={submitChange} data-testid="two-factor-change">
			<h3 class="font-semibold">{changes[change].title}</h3>
			<p>{changes[change].text}</p>
			<TwoFactorCodeInput
				id="two-factor-change-code"
				bind:value={code}
				bind:input={codeInput}
				disabled={busy}
			/>
			<div class="flex flex-wrap gap-3">
				<button
					type="submit"
					class="btn variant-filled"
					disabled={locked || !code.trim()}
					data-testid="two-factor-change-submit"
				>
					{changes[change].submit}
				</button>
				<button type="button" class="btn variant-soft" disabled={busy} onclick={closeForm}>
					Abbrechen
				</button>
			</div>
		</form>
	{:else if status?.enabled}
		<p data-testid="two-factor-status">
			<strong>Eingeschaltet</strong>{status.enabled_at ? ` seit ${date(status.enabled_at)}` : ''}.
			Unbenutzte Wiederherstellungscodes: {status.recovery_codes_left}.
		</p>
		{#if status.recovery_codes_left <= FEW_CODES}
			<p data-testid="recovery-codes-low">
				Du hast nur noch wenige Wiederherstellungscodes. Erstelle am besten neue.
			</p>
		{/if}
		<div class="flex flex-wrap gap-3">
			{#each ['replace', 'renew', 'disable'] as const as name (name)}
				<button
					type="button"
					class="btn variant-soft"
					disabled={locked}
					onclick={() => openChange(name)}
					data-testid="two-factor-{name}"
				>
					{changes[name].button}
				</button>
			{/each}
		</div>
	{:else if status && !status.password_sign_in}
		<p data-testid="two-factor-no-password">
			Dein Konto hat kein Passwort. Du meldest dich mit Passkey, Google oder GitHub an und brauchst
			diese Einstellung deshalb nicht.
		</p>
	{:else if status}
		<p data-testid="two-factor-status"><strong>Ausgeschaltet.</strong></p>
		<button
			type="button"
			class="btn variant-filled"
			disabled={locked}
			onclick={openSetup}
			data-testid="two-factor-enable"
		>
			Zwei-Faktor-Anmeldung einrichten
		</button>
	{:else if busy}
		<p role="status">Einstellung wird geladen …</p>
	{:else if error}
		<button
			type="button"
			class="btn variant-soft"
			disabled={unavailable}
			onclick={load}
			data-testid="two-factor-retry"
		>
			Erneut versuchen
		</button>
	{/if}
</section>
