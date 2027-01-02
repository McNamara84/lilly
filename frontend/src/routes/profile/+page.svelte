<script lang="ts">
	import SeriesProgress from '#lib/components/member/SeriesProgress.svelte';
	import ConditionGuide from '#lib/components/collection/ConditionGuide.svelte';
	import { fetchCollectionStats, type CollectionStats } from '#lib/api/collection.js';
	import { fetchReadingProgress } from '#lib/api/reading.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		deleteAvatar,
		fetchOwnProfile,
		updateProfile,
		updateVisibility,
		uploadAvatar,
		type OwnProfile
	} from '#lib/api/profile.js';
	import {
		fetchPrivacyConsents,
		startOAuth,
		type OAuthProvider,
		type PrivacyConsent
	} from '#lib/api/auth.js';
	import {
		availableOAuthMethods,
		fetchAccountDeletionOptions,
		requestAccountDeletion,
		reauthenticateWithPassword,
		type AccountDeletionOptions
	} from '#lib/api/account-erasure.js';
	import { DEFAULT_PHOTO_POLICY, fetchPhotoPolicy, type PhotoPolicy } from '#lib/api/media.js';
	import { initials } from '#lib/community/initials.js';
	import TwoFactorCodeInput from '#lib/components/auth/TwoFactorCodeInput.svelte';
	import DeviceSettings from '#lib/components/offline/DeviceSettings.svelte';
	import ActionMessage, { type ActionResult } from '#lib/components/ui/ActionMessage.svelte';
	import RatingSummary from '#lib/components/trade/RatingSummary.svelte';
	import { preparePhoto } from '#lib/media/prepare-photo.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { trackUnsavedChanges } from '#lib/offline/pwa.svelte.js';
	import { deactivateAccountLocally, getAuthState, setUser } from '#lib/stores/auth.svelte.js';
	import { passkeysSupported } from '#lib/passkeys/browser.js';
	import { confirmWithPasskey } from '#lib/passkeys/ceremonies.js';
	import { errorMessage, rejectedFields, UserError } from '#lib/errors/index.js';
	import { PasskeyCancelled } from '#lib/passkeys/errors.js';
	import { parseApiTimestamp } from '#lib/utils/api-timestamp.js';
	import { takeReauthReturn } from '#lib/utils/reauth-return.js';
	import { requireSignIn } from '#lib/utils/sign-in-return.js';

	const auth = getAuthState();
	onMount(() => {
		const reauth = new URLSearchParams(window.location.search).get('reauth');
		const returnPage = takeReauthReturn();
		if (returnPage && reauth === 'success') void goto(resolve(returnPage));
		passkeySupported = passkeysSupported();
	});
	const offlineStatus = getOfflineStatus();

	let profile = $state<OwnProfile | null>(null);
	let profilePublic = $state(false);
	let collectionPublic = $state(false);
	let displayName = $state('');
	let location = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let profileSaving = $state(false);
	let avatarSaving = $state(false);
	/** The name of the file that is still being prepared. */
	let preparingAvatar = $state<string | null>(null);
	let avatarVersion = $state(0);
	let loadError = $state<string | null>(null);
	let avatarMessage = $state.raw<ActionResult | null>(null);
	let profileMessage = $state.raw<ActionResult | null>(null);
	let visibilityMessage = $state.raw<ActionResult | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let privacyConsents = $state<PrivacyConsent[]>([]);
	let privacyConsentsError = $state<string | null>(null);
	let photoPolicy = $state<PhotoPolicy>(DEFAULT_PHOTO_POLICY);
	let deletionOptions = $state<AccountDeletionOptions | null>(null);
	let deletionOptionsError = $state<string | null>(null);
	let deletionOptionsLoading = $state(false);
	let deletionDialog = $state<HTMLDialogElement>();
	let deletionConfirmation = $state('');
	let deletionPassword = $state('');
	let deletionCode = $state('');
	let deleting = $state(false);
	let deletionError = $state<string | null>(null);
	let deletionScheduled = $state(false);
	let oauthReauthLoading = $state<OAuthProvider | null>(null);
	let passkeySupported = $state(false);
	let passkeyReauthLoading = $state(false);
	let deletionOffline = $derived(auth.isOfflineSession || !offlineStatus.online);

	$effect(() => {
		if (!auth.isLoading && !auth.isAuthenticated) {
			requireSignIn();
		} else if (!auth.isLoading && auth.isAuthenticated && profile === null && loading) {
			void loadProfile();
		}
	});

	let totals = $state.raw<CollectionStats>();
	let readCount = $state<number>();
	async function loadProfile() {
		loading = true;
		loadError = null;
		privacyConsentsError = null;
		deletionOptionsError = null;
		const [profileResult, consentsResult, policyResult, deletionResult] = await Promise.allSettled([
			fetchOwnProfile(),
			fetchPrivacyConsents(),
			fetchPhotoPolicy(),
			fetchAccountDeletionOptions()
		]);
		if (profileResult.status === 'fulfilled') {
			profile = profileResult.value;
			void fetchCollectionStats()
				.then((stats) => {
					totals = stats;
				})
				.catch(() => {
					/* The settings remain available. */
				});
			void fetchReadingProgress()
				.then((progress) => {
					readCount = progress.reduce((sum, series) => sum + series.read_count, 0);
				})
				.catch(() => {
					/* Optional reading summary. */
				});
			profilePublic = profile.profile_public;
			collectionPublic = profile.collection_public;
			displayName = profile.display_name;
			location = profile.location ?? '';
		} else {
			const cause = profileResult.reason;
			loadError = errorMessage(cause, 'Das Profil konnte nicht geladen werden.');
		}
		if (consentsResult.status === 'fulfilled') {
			privacyConsents = consentsResult.value;
		} else {
			const cause = consentsResult.reason;
			privacyConsentsError = errorMessage(
				cause,
				'Die Datenschutz-Einwilligungen konnten nicht geladen werden.'
			);
		}
		if (policyResult.status === 'fulfilled') photoPolicy = policyResult.value;
		if (deletionResult.status === 'fulfilled') {
			deletionOptions = deletionResult.value;
		} else {
			const cause = deletionResult.reason;
			deletionOptionsError = errorMessage(cause, 'Die Löschoptionen konnten nicht geladen werden.');
		}
		loading = false;
	}

	async function reloadDeletionOptions() {
		deletionOptionsLoading = true;
		deletionOptionsError = null;
		try {
			deletionOptions = await fetchAccountDeletionOptions();
		} catch (cause) {
			deletionOptionsError = errorMessage(cause, 'Die Löschoptionen konnten nicht geladen werden.');
		} finally {
			deletionOptionsLoading = false;
		}
	}

	function validateProfileFields(): boolean {
		const nextErrors: Record<string, string> = {};
		const normalizedName = displayName.trim();
		const normalizedLocation = location.trim();
		if ([...normalizedName].length < 2 || [...normalizedName].length > 100) {
			nextErrors.display_name = 'Der Anzeigename muss 2 bis 100 Zeichen lang sein.';
		}
		if ([...normalizedLocation].length > 255) {
			nextErrors.location = 'Der Standort darf höchstens 255 Zeichen lang sein.';
		}
		fieldErrors = nextErrors;
		return Object.keys(nextErrors).length === 0;
	}

	async function saveProfile(event: SubmitEvent) {
		event.preventDefault();
		profileMessage = null;
		if (!validateProfileFields()) return;
		profileSaving = true;
		try {
			const updated = await updateProfile({
				display_name: displayName.trim(),
				location: location.trim() || null
			});
			profile = updated;
			displayName = updated.display_name;
			location = updated.location ?? '';
			if (auth.user) setUser({ ...auth.user, display_name: updated.display_name });
			profileMessage = { kind: 'success', text: 'Profildaten gespeichert.' };
		} catch (cause) {
			fieldErrors = rejectedFields(cause);
			profileMessage = {
				kind: 'error',
				text: errorMessage(cause, 'Die Profildaten konnten nicht gespeichert werden.')
			};
		} finally {
			profileSaving = false;
		}
	}

	async function selectAvatar(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		avatarMessage = null;
		if (!photoPolicy.allowed_media_types.includes(file.type)) {
			avatarMessage = { kind: 'error', text: 'Bitte wähle ein JPEG-, PNG- oder WebP-Bild.' };
			return;
		}
		avatarSaving = true;
		preparingAvatar = file.name;
		try {
			const prepared = await preparePhoto(file, photoPolicy);
			if (prepared.size > photoPolicy.max_upload_bytes) {
				avatarMessage = {
					kind: 'error',
					text: `Das Bild darf höchstens ${formatBytes(photoPolicy.max_upload_bytes)} groß sein.`
				};
				return;
			}
			preparingAvatar = null;
			profile = await uploadAvatar(prepared);
			avatarVersion = Date.now();
			avatarMessage = { kind: 'success', text: 'Avatar gespeichert.' };
		} catch (cause) {
			avatarMessage = {
				kind: 'error',
				text: errorMessage(cause, 'Der Avatar konnte nicht gespeichert werden.')
			};
		} finally {
			preparingAvatar = null;
			avatarSaving = false;
		}
	}

	async function removeAvatar() {
		avatarSaving = true;
		avatarMessage = null;
		try {
			await deleteAvatar();
			if (profile) profile = { ...profile, avatar_url: null };
			avatarMessage = { kind: 'success', text: 'Avatar entfernt.' };
		} catch (cause) {
			avatarMessage = {
				kind: 'error',
				text: errorMessage(cause, 'Der Avatar konnte nicht entfernt werden.')
			};
		} finally {
			avatarSaving = false;
		}
	}

	function formatBytes(bytes: number): string {
		return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
	}

	function registrationMethodLabel(method: PrivacyConsent['registration_method']): string {
		switch (method) {
			case 'google':
				return 'Google';
			case 'github':
				return 'GitHub';
			case 'passkey':
				return 'Passkey';
			case 'legacy':
				return 'Bestehendes Konto';
			default:
				return 'E-Mail und Passwort';
		}
	}

	async function saveVisibility() {
		saving = true;
		visibilityMessage = null;
		try {
			const settings = await updateVisibility({
				profile_public: profilePublic,
				collection_public: collectionPublic
			});
			profilePublic = settings.profile_public;
			collectionPublic = settings.collection_public;
			if (profile) {
				profile.profile_public = profilePublic;
				profile.collection_public = collectionPublic;
			}
			visibilityMessage = { kind: 'success', text: 'Sichtbarkeit gespeichert.' };
		} catch (cause) {
			visibilityMessage = {
				kind: 'error',
				text: errorMessage(cause, 'Die Sichtbarkeit konnte nicht gespeichert werden.')
			};
		} finally {
			saving = false;
		}
	}

	function openDeletionDialog() {
		deletionConfirmation = '';
		deletionPassword = deletionCode = '';
		deletionError = null;
		deletionDialog?.showModal();
	}

	async function reauthenticateOAuth(provider: OAuthProvider) {
		oauthReauthLoading = provider;
		deletionError = null;
		try {
			window.location.assign(await startOAuth(provider, 'reauth'));
		} catch (cause) {
			deletionError = errorMessage(cause, 'Die Anmeldung konnte nicht gestartet werden.');
			oauthReauthLoading = null;
		}
	}

	async function reauthenticatePasskey() {
		passkeyReauthLoading = true;
		deletionError = null;
		try {
			await confirmWithPasskey();
			await reloadDeletionOptions();
		} catch (cause) {
			deletionError =
				cause instanceof PasskeyCancelled
					? 'Die Bestätigung wurde abgebrochen. Du kannst es erneut versuchen.'
					: errorMessage(cause, 'Die Bestätigung ist fehlgeschlagen.');
		} finally {
			passkeyReauthLoading = false;
		}
	}

	async function deleteAccount(event: SubmitEvent) {
		event.preventDefault();
		if (!deletionOptions || deletionOffline) return;
		deleting = true;
		deletionError = null;
		try {
			if (!deletionScheduled) {
				if (!deletionOptions.recent_authentication) {
					if (!deletionOptions.password) {
						throw new UserError(
							'Bitte bestätige deine Anmeldung zuerst mit einem Passkey oder einem verknüpften Anbieter.'
						);
					}
					await reauthenticateWithPassword(deletionPassword, deletionCode);
					// A code works only once, so a repeated attempt must not send it again.
					deletionOptions = { ...deletionOptions, recent_authentication: true };
				}
				await requestAccountDeletion(deletionConfirmation);
				deletionScheduled = true;
			}
			await deactivateAccountLocally();
			deletionDialog?.close();
			await goto(resolve('account/deletion'));
		} catch (cause) {
			const apiError = cause as (Error & { code?: string }) | null;
			if (apiError?.code === 'RECENT_AUTH_REQUIRED') {
				await reloadDeletionOptions();
				deletionError =
					'Bitte bestätige deine Anmeldung erneut und versuche es danach noch einmal.';
			} else {
				deletionError = errorMessage(cause, 'Das Konto konnte nicht deaktiviert werden.');
			}
			deleting = false;
		}
	}
</script>

<svelte:head>
	<title>Mein Profil – LILLY</title>
</svelte:head>

<div class="member-content">
	<div>
		<h1 class="mb-6 text-2xl font-bold" style="color: var(--text-primary);">Mein Profil</h1>

		{#if loading}
			<p data-testid="profile-loading">Profil wird geladen …</p>
		{:else if loadError}
			<p role="alert" style="color: var(--color-error-foreground);" data-testid="profile-error">
				{loadError}
			</p>
			<DeviceSettings />
		{:else if profile}
			<div class="account">
				<div class="panel space-y-4">
					<div class="flex items-center gap-4">
						<div
							class="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full text-2xl font-bold"
							style="background: var(--rose);color:var(--link);"
							data-testid="profile-avatar"
						>
							{#if profile.avatar_url}
								<img
									src={`${profile.avatar_url}?v=${avatarVersion}`}
									alt={`Avatar von ${profile.display_name}`}
									class="h-full w-full object-cover"
								/>
							{:else}
								<span aria-hidden="true">{initials(profile.display_name)}</span>
								<span class="sr-only">Kein Avatar hochgeladen</span>
							{/if}
						</div>
						<div>
							<h2 class="mb-1" data-testid="profile-display-name">{profile.display_name}</h2>
							<RatingSummary summary={profile.rating_summary} />
							<p class="flex items-center gap-2 text-sm">
								<img class="ink-icon" src="/member/users.svg" alt="" />{profile.profile_public
									? 'Öffentliches Profil'
									: 'Privates Profil'}
							</p>
						</div>
					</div>
					{#if totals}
						<p class="border-t border-[var(--glass-border)] pt-4">
							<strong>{totals.total_owned.toLocaleString('de-DE')}</strong>
							{totals.total_owned === 1 ? 'Heft' : 'Hefte'} im Regal{#if readCount !== undefined}
								&nbsp;·&nbsp;<strong>{readCount.toLocaleString('de-DE')}</strong> gelesen{/if}
						</p>
						<SeriesProgress series={totals.series_stats} />
					{/if}
				</div>
				<div>
					<h2 class="mb-4">Mein Konto</h2>
					<div class="choices">
						<a href={resolve('profile#visibility-heading')}>
							<img src="/member/lock.svg" class="ink-icon" alt="" />Profil und Sammlung freigeben<img
								class="ink-icon"
								src="/member/chevron.svg"
								alt=""
							/>
						</a>
						<a href={resolve('trades/wanted')}>
							<img src="/member/heart.svg" class="ink-icon" alt="" />Wunschliste&nbsp;<span>
								{totals?.total_wanted ?? ''}
							</span><img class="ink-icon" src="/member/chevron.svg" alt="" />
						</a>
						<a href={resolve('trades/offers')}>
							<img src="/member/exchange.svg" class="ink-icon" alt="" />Tauschliste<img
								class="ink-icon"
								src="/member/chevron.svg"
								alt=""
							/>
						</a>
						<div><img src="/member/book.svg" alt="" class="ink-icon" /><ConditionGuide /></div>
					</div>
					<nav aria-label="Konto" class="mt-5 flex text-base flex-wrap gap-x-6 gap-y-2">
						<a
							href={resolve('account/security')}
							class="link inline-block"
							data-testid="account-security-link"
						>
							Anmeldung und Sicherheit
						</a>
						<a
							href={resolve('account/data-export')}
							class="link inline-block"
							data-testid="personal-data-export-link"
						>
							Persönliche Daten exportieren
						</a>
					</nav>
				</div>
			</div>
			<section class="glass-elevated mb-6 rounded-lg p-6" aria-labelledby="profile-data-heading">
				<h2 id="profile-data-heading" class="mb-5 text-lg font-semibold">Profildaten</h2>
				<fieldset class="mb-6 space-y-2">
					<legend class="font-semibold">Profilbild</legend>
					<p class="text-sm break-words" style="color: var(--text-tertiary);">
						{preparingAvatar
							? `${preparingAvatar} wird vorbereitet …`
							: 'JPEG, PNG oder WebP · große Fotos werden verkleinert'}
					</p>
					<div class="flex flex-wrap gap-2">
						<label
							for="profile-avatar-input"
							class="cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold"
							style="background: var(--surface-raised);"
						>
							{avatarSaving
								? 'Verarbeitung …'
								: profile.avatar_url
									? 'Avatar ersetzen'
									: 'Avatar wählen'}
						</label>
						<input
							id="profile-avatar-input"
							type="file"
							accept={photoPolicy.allowed_media_types.join(',')}
							class="sr-only"
							disabled={avatarSaving}
							onchange={selectAvatar}
							data-testid="profile-avatar-input"
						/>
						<!-- Other devices would open the same file dialog twice. -->
						<div class="hidden pointer-coarse:contents">
							<label
								for="profile-avatar-camera-input"
								class="cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold"
								style="background: var(--surface-raised);"
							>
								Foto aufnehmen
							</label>
							<input
								id="profile-avatar-camera-input"
								type="file"
								accept={photoPolicy.allowed_media_types.join(',')}
								capture="user"
								class="sr-only"
								disabled={avatarSaving}
								onchange={selectAvatar}
								data-testid="profile-avatar-camera-input"
							/>
						</div>
						{#if profile.avatar_url}
							<button
								type="button"
								class="rounded-lg px-3 py-2 text-sm disabled:opacity-50"
								disabled={avatarSaving}
								onclick={removeAvatar}
								data-testid="delete-avatar"
							>
								Avatar entfernen
							</button>
						{/if}
					</div>
					<ActionMessage result={avatarMessage} testid="avatar-message" />
				</fieldset>

				<form
					class="grid gap-4 sm:grid-cols-2"
					use:trackUnsavedChanges={() =>
						displayName !== profile?.display_name || location !== (profile?.location ?? '')}
					onsubmit={saveProfile}
					novalidate
				>
					<div>
						<label for="profile-display-name-input" class="mb-1 block text-sm font-medium">
							Anzeigename
						</label>
						<input
							id="profile-display-name-input"
							type="text"
							bind:value={displayName}
							minlength="2"
							required
							disabled={profileSaving}
							aria-invalid={fieldErrors.display_name ? 'true' : undefined}
							aria-describedby={fieldErrors.display_name ? 'display-name-error' : undefined}
							class="input w-full"
							data-testid="profile-display-name-input"
						/>
						{#if fieldErrors.display_name}
							<p
								id="display-name-error"
								class="mt-1 text-sm"
								style="color: var(--color-error-foreground);"
							>
								{fieldErrors.display_name}
							</p>
						{/if}
					</div>
					<div>
						<label for="profile-location-input" class="mb-1 block text-sm font-medium">
							Ort oder Region (optional)
						</label>
						<input
							id="profile-location-input"
							type="text"
							bind:value={location}
							autocomplete="address-level2"
							disabled={profileSaving}
							aria-invalid={fieldErrors.location ? 'true' : undefined}
							aria-describedby={fieldErrors.location
								? 'location-hint location-error'
								: 'location-hint'}
							class="input w-full"
							data-testid="profile-location-input"
						/>
						<p id="location-hint" class="mt-1 text-xs" style="color: var(--text-tertiary);">
							Bitte keine genaue Anschrift angeben.
						</p>
						{#if fieldErrors.location}
							<p
								id="location-error"
								class="mt-1 text-sm"
								style="color: var(--color-error-foreground);"
							>
								{fieldErrors.location}
							</p>
						{/if}
					</div>
					<div class="sm:col-span-2">
						<p class="mb-3 text-sm" style="color: var(--text-tertiary);">
							E-Mail: <span data-testid="profile-email">{profile.email}</span>
						</p>
						<button
							type="submit"
							class="public-action"
							disabled={profileSaving}
							data-testid="save-profile"
						>
							{profileSaving ? 'Speichern …' : 'Profildaten speichern'}
						</button>
						<ActionMessage result={profileMessage} testid="profile-message" />
					</div>
				</form>
			</section>

			<section
				class="glass-elevated mb-6 rounded-lg p-6"
				aria-labelledby="privacy-consents-heading"
			>
				<h2 id="privacy-consents-heading" class="mb-2 text-lg font-semibold">
					Datenschutz-Einwilligungen
				</h2>
				<p class="mb-4 text-sm" style="color: var(--text-secondary);">
					Diese Historie ist nur für dich sichtbar und wird bei späteren Versionen nicht
					überschrieben.
				</p>
				{#if privacyConsentsError}
					<p
						class="text-sm"
						role="alert"
						style="color: var(--color-error-foreground);"
						data-testid="privacy-consents-error"
					>
						{privacyConsentsError}
					</p>
				{:else if privacyConsents.length === 0}
					<p class="text-sm" data-testid="privacy-consents-empty">
						Für dieses Konto wurde noch kein versionierter Eintrag übernommen.
					</p>
				{:else}
					<ul class="space-y-3" data-testid="privacy-consents-list">
						{#each privacyConsents as consent (consent.policy_version)}
							<li class="rounded-lg p-3" style="background: var(--surface-raised);">
								<strong>Version {consent.policy_version}</strong>
								<span class="block text-sm" style="color: var(--text-secondary);">
									{parseApiTimestamp(consent.consented_at).toLocaleString('de-DE')} ·
									{registrationMethodLabel(consent.registration_method)}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="glass-elevated rounded-lg p-6" aria-labelledby="visibility-heading">
				<h2 tabindex="-1" id="visibility-heading" class="mb-2 text-lg font-semibold">
					Sichtbarkeit
				</h2>

				<p class="mb-5 text-sm" style="color: var(--text-secondary);">
					Profil und Sammlung können unabhängig voneinander freigegeben werden. Sind beide
					öffentlich, erscheinst du unter <a href={resolve('explore')} class="link"> Entdecken </a> in
					der Liste der Sammlungen.
				</p>

				<div class="space-y-5">
					<label class="flex cursor-pointer items-start justify-between gap-4" for="profile-public">
						<span>
							<span class="block font-medium">Profil öffentlich</span>
							<span class="block text-sm" style="color: var(--text-tertiary);">
								Anzeigename, Avatar, Standort, Mitgliedsdatum und deine durchschnittlichen
								Tauschbewertungen werden öffentlich sichtbar. Die Rangliste aktiver Tauschpartner
								zeigt deinen Namen.
							</span>
						</span>
						<input
							id="profile-public"
							type="checkbox"
							bind:checked={profilePublic}
							disabled={saving}
							class="mt-1 h-5 w-5 shrink-0"
							data-testid="profile-public-toggle"
						/>
					</label>

					<label
						class="flex cursor-pointer items-start justify-between gap-4"
						for="collection-public"
					>
						<span>
							<span class="block font-medium">Sammlung öffentlich</span>
							<span class="block text-sm" style="color: var(--text-tertiary);">
								Andere können deine Sammlung und ihre Statistiken ansehen.
							</span>
							<strong
								id="collection-public-warning"
								class="mt-1 block text-sm"
								style="color: var(--color-warning);"
							>
								Öffentliche Sammlungen zeigen auch deine persönlichen Heftnotizen.
							</strong>
						</span>
						<input
							id="collection-public"
							type="checkbox"
							bind:checked={collectionPublic}
							disabled={saving}
							aria-describedby="collection-public-warning"
							class="mt-1 h-5 w-5 shrink-0"
							data-testid="collection-public-toggle"
						/>
					</label>
				</div>

				<div class="mt-6 flex flex-wrap items-center gap-3">
					<button
						type="button"
						class="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
						style="background: var(--color-brand-500); color: #000;"
						disabled={saving}
						onclick={saveVisibility}
						data-testid="save-visibility"
					>
						{saving ? 'Speichern …' : 'Sichtbarkeit speichern'}
					</button>
					{#if collectionPublic}
						<a href={resolve(`users/${profile.id}/collection`)} class="link text-sm">
							Öffentliche Sammlung ansehen
						</a>
					{/if}
				</div>
				<ActionMessage result={visibilityMessage} testid="visibility-message" />
			</section>

			<DeviceSettings />

			<section
				class="glass-elevated mt-6 rounded-lg border p-6"
				style="border-color: var(--color-error);"
				aria-labelledby="delete-account-heading"
			>
				<h2 id="delete-account-heading" class="text-lg font-semibold">Konto löschen</h2>
				<p class="mt-2 text-sm" style="color: var(--text-secondary);">
					Das Konto wird sofort deaktiviert und nach sieben Tagen endgültig gelöscht. Profil,
					Sammlung, Fotos und Zugangsdaten werden entfernt; gemeinsame abgeschlossene
					Tauschhistorien bleiben anonymisiert erhalten. Laufende Tausche werden sofort abgebrochen
					und bei einem Widerruf nicht wieder geöffnet.
				</p>
				{#if deletionOptionsError}
					<div class="mt-4" aria-live="polite">
						<p
							role="alert"
							style="color: var(--color-error-foreground);"
							data-testid="account-deletion-options-error"
						>
							{deletionOptionsError}
						</p>
						<button
							type="button"
							class="mt-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
							disabled={deletionOptionsLoading}
							onclick={reloadDeletionOptions}
							data-testid="retry-account-deletion-options"
						>
							{deletionOptionsLoading ? 'Wird geladen …' : 'Erneut versuchen'}
						</button>
					</div>
				{/if}
				<button
					type="button"
					class="mt-5 rounded-lg border px-4 py-2 font-semibold disabled:opacity-50"
					style="border-color: var(--color-error-foreground); color: var(--color-error-foreground);"
					disabled={!deletionOptions || deletionOffline}
					onclick={openDeletionDialog}
					data-testid="open-account-deletion"
				>
					Konto löschen …
				</button>
				{#if deletionOffline}
					<p class="mt-2 text-sm">Diese Aktion ist offline nicht verfügbar.</p>
				{/if}
			</section>
		{/if}
	</div>
</div>

<dialog
	bind:this={deletionDialog}
	class="glass-elevated m-auto w-[min(92vw,36rem)] rounded-xl p-6 backdrop:bg-black/60"
	onclose={() => (deletionError = null)}
>
	<h2 class="text-xl font-bold">Kontolöschung bestätigen</h2>
	{#if deletionOptions}
		<p class="mt-3 text-sm" style="color: var(--text-secondary);">
			Du kannst die Löschung innerhalb von {deletionOptions.grace_days} Tagen widerrufen.
		</p>

		{#if !deletionOptions.recent_authentication}
			<div class="mt-5">
				<p class="mb-2 font-medium">Anmeldung erneut bestätigen</p>
				{#if deletionOptions.password}
					<label for="deletion-password" class="mb-1 block text-sm">Passwort</label>
					<input
						id="deletion-password"
						type="password"
						autocomplete="current-password"
						bind:value={deletionPassword}
						class="input w-full"
					/>
					{#if deletionOptions.two_factor}
						<div class="mt-3">
							<TwoFactorCodeInput id="deletion-code" bind:value={deletionCode} />
						</div>
					{/if}
				{/if}
				{#if deletionOptions.passkey && passkeySupported}
					<button
						type="button"
						class="mt-3 rounded-lg border px-3 py-2 text-sm"
						disabled={passkeyReauthLoading || oauthReauthLoading !== null}
						onclick={reauthenticatePasskey}
						data-testid="deletion-confirm-passkey"
					>
						{passkeyReauthLoading ? 'Warte auf Passkey …' : 'Mit Passkey bestätigen'}
					</button>
				{/if}
				{#if availableOAuthMethods(deletionOptions).length > 0}
					<div class="mt-3 flex flex-wrap gap-2">
						{#each availableOAuthMethods(deletionOptions) as provider (provider)}
							<button
								type="button"
								class="rounded-lg border px-3 py-2 text-sm"
								disabled={oauthReauthLoading !== null}
								onclick={() => reauthenticateOAuth(provider)}
							>
								{oauthReauthLoading === provider
									? 'Weiterleitung …'
									: `Mit ${provider === 'google' ? 'Google' : 'GitHub'} bestätigen`}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<form class="mt-5" onsubmit={deleteAccount}>
			<label for="deletion-confirmation" class="mb-1 block text-sm font-medium">
				Gib exakt <strong>{deletionOptions.confirmation_phrase}</strong> ein:
			</label>
			<input
				id="deletion-confirmation"
				type="text"
				bind:value={deletionConfirmation}
				autocomplete="off"
				class="input w-full"
				data-testid="account-deletion-confirmation"
			/>
			<div class="mt-5 flex flex-wrap justify-end gap-3">
				<button type="button" class="rounded-lg px-4 py-2" onclick={() => deletionDialog?.close()}>
					Abbrechen
				</button>

				<button
					type="submit"
					class="rounded-lg px-4 py-2 font-semibold disabled:opacity-50"
					style="background: var(--color-error); color: #000;"
					disabled={deleting ||
						deletionConfirmation !== deletionOptions.confirmation_phrase ||
						deletionOffline}
					data-testid="confirm-account-deletion"
				>
					{deleting
						? deletionScheduled
							? 'Lokale Daten werden gelöscht …'
							: 'Konto wird deaktiviert …'
						: deletionScheduled
							? 'Lokale Daten erneut löschen'
							: 'Konto endgültig vormerken'}
				</button>
			</div>
		</form>
		<div class="mt-3 min-h-6" aria-live="assertive">
			{#if deletionError}<p role="alert" style="color: var(--color-error-foreground);">
					{deletionError}
				</p>{/if}
		</div>
	{/if}
</dialog>

<style>
	.account {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
		gap: 1.75rem;
		align-items: start;
		margin-bottom: 2rem;
	}
	.choices {
		display: grid;
		gap: 0.875rem;
	}
	.choices > a,
	.choices > div {
		display: flex;
		align-items: center;
		gap: 0.875rem;
		border: 1px solid var(--glass-border);
		border-radius: 0.5rem;
		padding: 0.4rem 1rem;
		min-height: 3.75rem;
		font-weight: 600;
		background: var(--surface-raised);
	}
	.choices > div {
		align-items: flex-start;
	}
	.choices > div > img {
		margin-top: 0.875rem;
	}
	.choices :global(details) {
		flex: 1;
	}
	.choices a:hover {
		text-decoration: underline;
	}
	.choices a span {
		margin-left: auto;
	}
	.choices a:not(:has(span)) img:last-child {
		margin-left: auto;
	}
	@media (width<54rem) {
		.account {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
