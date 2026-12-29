<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import {
		DEFAULT_PHOTO_POLICY,
		deleteCollectionPhoto,
		fetchCollectionPhotos,
		fetchPhotoPolicy,
		uploadCollectionPhoto,
		type CollectionPhoto,
		type PhotoPolicy
	} from '#lib/api/media.js';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { preparePhoto } from '#lib/media/prepare-photo.js';
	import { getOfflineStatus } from '#lib/offline/status.svelte.js';
	import { absorbDoubleClick } from '#lib/utils/double-click.js';

	interface Props {
		entryId: number;
		/** Reports null while the number of photos is unknown. */
		onphotoschange?: (count: number | null) => void;
	}

	let { entryId, onphotoschange }: Props = $props();
	let photos = $state<CollectionPhoto[]>([]);
	let policy = $state<PhotoPolicy>(DEFAULT_PHOTO_POLICY);
	let loading = $state(true);
	/** False after a failure, because then photos may exist that are not shown. */
	let complete = $state(false);
	let uploading = $state(false);
	/** Null while the photo is prepared. */
	let progress = $state<number | null>(null);
	let currentFileName = $state('');
	let pendingPreviewUrl = $state<string | null>(null);
	let message = $state<string | null>(null);
	let messageKind = $state<'status' | 'error'>('status');
	let selectedPhoto = $state<CollectionPhoto | null>(null);
	let photoToDelete = $state<CollectionPhoto | null>(null);
	let fileInput = $state<HTMLInputElement>();
	let cameraInput = $state<HTMLInputElement>();
	let dropzone = $state<HTMLButtonElement>();
	let photoDialog = $state<HTMLDialogElement>();
	let uploadController: AbortController | null = null;
	let deleteController: AbortController | null = null;
	const offline = getOfflineStatus();

	const remainingSlots = $derived(Math.max(0, policy.max_photos - photos.length));
	const canUpload = $derived(offline.online && !uploading && remainingSlots > 0);
	const acceptedTypes = $derived(policy.allowed_media_types.join(','));
	const maxSizeLabel = $derived(formatBytes(policy.max_upload_bytes));

	$effect(() => {
		const currentEntryId = entryId;
		const isOnline = offline.online;
		const controller = new AbortController();
		uploadController?.abort();
		deleteController?.abort();
		photos = [];
		complete = false;
		selectedPhoto = null;
		photoToDelete = null;
		pendingPreviewUrl = null;
		uploading = false;
		progress = null;
		currentFileName = '';
		loading = true;
		message = null;
		if (!isOnline) {
			loading = false;
			showMessage('Eigene Fotos sind offline nicht verfügbar.', 'status');
			return () => controller.abort();
		}
		Promise.all([
			fetchPhotoPolicy(controller.signal).catch(() => DEFAULT_PHOTO_POLICY),
			fetchCollectionPhotos(currentEntryId, controller.signal)
		])
			.then(([loadedPolicy, loadedPhotos]) => {
				if (controller.signal.aborted) return;
				policy = loadedPolicy;
				photos = sortPhotos(loadedPhotos);
				complete = true;
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return;
				showMessage(errorMessage(error, 'Fotos konnten nicht geladen werden.'), 'error');
			})
			.finally(() => {
				if (!controller.signal.aborted) loading = false;
			});
		return () => controller.abort();
	});

	$effect(() => {
		const count = complete ? photos.length : null;
		untrack(() => onphotoschange?.(count));
	});

	async function handleFileSelection(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const files = Array.from(input.files ?? []);
		// Lets the same file be chosen again.
		input.value = '';
		await uploadFiles(files);
	}

	async function handleDrop(event: DragEvent) {
		event.preventDefault();
		await uploadFiles(Array.from(event.dataTransfer?.files ?? []));
	}

	function allowDrop(event: DragEvent) {
		if (canUpload) event.preventDefault();
	}

	async function uploadFiles(files: File[]) {
		if (!canUpload || files.length === 0) return;
		const targetEntryId = entryId;
		const freeSlots = remainingSlots;
		const errors: string[] = [];
		let uploadedCount = 0;
		message = null;
		uploading = true;
		const controller = new AbortController();
		uploadController = controller;
		// One after the other, because a phone could run out of memory.
		for (const file of files.slice(0, freeSlots)) {
			try {
				const photo = await uploadFile(targetEntryId, file, controller.signal);
				if (controller.signal.aborted) return;
				photos = sortPhotos([...photos, photo]);
				uploadedCount++;
			} catch (error) {
				// The effect above has already reset everything.
				if (controller.signal.aborted) return;
				const text = errorMessage(error, 'Foto konnte nicht hochgeladen werden.');
				const named = files.length === 1 || text.includes(`„${file.name}“`);
				errors.push(named ? text : `„${file.name}“: ${text}`);
			}
		}
		uploadController = null;
		uploading = false;
		currentFileName = '';
		const skipped = files.length - uploadedCount - errors.length;
		if (files.length === 1 && uploadedCount === 1) {
			showMessage(`„${files[0].name}“ wurde hochgeladen.`, 'status');
		} else {
			showMessage(
				[
					uploadedCount > 0 && `${photoCountLabel(uploadedCount)} hochgeladen.`,
					...errors,
					skipped > 0 &&
						`${photoCountLabel(skipped)} nicht übernommen, weil nur ${slotLabel(freeSlots)} frei ${freeSlots === 1 ? 'war' : 'waren'}.`
				]
					.filter(Boolean)
					.join(' '),
				uploadedCount < files.length ? 'error' : 'status'
			);
		}
	}

	async function uploadFile(
		targetEntryId: number,
		file: File,
		signal: AbortSignal
	): Promise<CollectionPhoto> {
		currentFileName = file.name;
		progress = null;
		const prepared = await preparePhoto(file, policy);
		signal.throwIfAborted();
		validateFile(prepared, file.name);
		progress = 0;
		const previewUrl = URL.createObjectURL(prepared);
		pendingPreviewUrl = previewUrl;
		try {
			return await uploadCollectionPhoto(
				targetEntryId,
				prepared,
				(value) => {
					if (!signal.aborted) progress = value;
				},
				signal
			);
		} finally {
			URL.revokeObjectURL(previewUrl);
			if (pendingPreviewUrl === previewUrl) pendingPreviewUrl = null;
		}
	}

	const slotLabel = (count: number) => `${count} ${count === 1 ? 'Platz' : 'Plätze'}`;
	const photoCountLabel = (count: number) =>
		count === 1 ? '1 Foto wurde' : `${count} Fotos wurden`;

	function validateFile(file: File, name: string) {
		if (!policy.allowed_media_types.includes(file.type)) {
			throw new Error(`„${name}“ ist kein unterstütztes JPEG-, PNG- oder WebP-Bild.`);
		}
		if (file.size > policy.max_upload_bytes) {
			throw new Error(`„${name}“ ist größer als ${maxSizeLabel}.`);
		}
	}

	async function removePhoto() {
		const photo = photoToDelete;
		if (!photo) return;
		const deleteEntryId = entryId;
		const controller = new AbortController();
		deleteController = controller;
		message = null;
		try {
			await deleteCollectionPhoto(deleteEntryId, photo.id, controller.signal);
			if (entryId === deleteEntryId) {
				photos = photos.filter((candidate) => candidate.id !== photo.id);
				showMessage('Foto wurde gelöscht.', 'status');
			}
		} catch (error) {
			throw new Error(errorMessage(error, 'Foto konnte nicht gelöscht werden.'), { cause: error });
		} finally {
			if (deleteController === controller) deleteController = null;
		}
	}

	function handleDeleteAnswered() {
		const deleted = !photos.some((photo) => photo.id === photoToDelete?.id);
		photoToDelete = null;
		// The button that opened the question is gone with its photo.
		if (deleted) dropzone?.focus();
	}

	function showMessage(text: string, kind: 'status' | 'error') {
		message = text;
		messageKind = kind;
	}

	function sortPhotos(items: CollectionPhoto[]) {
		return [...items].sort(
			(left, right) => left.sort_order - right.sort_order || left.id - right.id
		);
	}

	function formatBytes(bytes: number) {
		return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MiB`;
	}

	function errorMessage(error: unknown, fallback: string) {
		return error instanceof Error && error.message ? error.message : fallback;
	}

	onDestroy(() => {
		uploadController?.abort();
		deleteController?.abort();
	});
</script>

<section class="mt-5" aria-labelledby="photo-uploader-heading" data-testid="photo-uploader">
	<div class="mb-2 flex items-center justify-between gap-3">
		<h3
			id="photo-uploader-heading"
			class="text-sm font-semibold"
			style="color: var(--text-primary);"
		>
			Eigene Fotos
		</h3>
		<span class="text-xs" style="color: var(--text-tertiary);" data-testid="photo-count">
			{photos.length}/{policy.max_photos}
		</span>
	</div>

	{#if loading}
		<p class="text-xs" style="color: var(--text-tertiary);">Fotos werden geladen …</p>
	{:else}
		{#if photos.length > 0 || pendingPreviewUrl}
			<div class="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="photo-grid">
				{#each photos as photo (photo.id)}
					<article
						class="relative overflow-hidden rounded-lg"
						style="border: 1px solid var(--glass-border);"
					>
						<button
							type="button"
							class="block aspect-square w-full cursor-zoom-in"
							onclick={() => (selectedPhoto = photo)}
							aria-label="Foto {photo.sort_order + 1} vergrößern"
						>
							<img
								src={photo.content_url}
								alt="Eigenes Foto {photo.sort_order + 1} des Sammlungsexemplars"
								class="h-full w-full object-cover"
								loading="lazy"
							/>
						</button>
						<button
							type="button"
							class="absolute right-1 top-1 rounded-md px-2 py-1 text-xs font-semibold cursor-pointer"
							style="background: rgb(0 0 0 / 75%); color: white;"
							disabled={!offline.online}
							onclick={() => (photoToDelete = photo)}
							aria-label="Foto {photo.sort_order + 1} löschen"
							data-testid="delete-photo-{photo.id}"
						>
							Löschen
						</button>
					</article>
				{/each}
				{#if pendingPreviewUrl}
					<article
						class="relative aspect-square overflow-hidden rounded-lg opacity-75"
						style="border: 1px solid var(--glass-border);"
						data-testid="pending-photo-preview"
					>
						<img
							src={pendingPreviewUrl}
							alt="Lokale Vorschau von {currentFileName}"
							class="h-full w-full object-cover"
						/>
						<span
							class="absolute inset-x-0 bottom-0 p-1 text-center text-xs font-semibold"
							style="background: rgb(0 0 0 / 75%); color: white;"
						>
							Upload {progress}%
						</span>
					</article>
				{/if}
			</div>
		{/if}

		<input
			bind:this={fileInput}
			type="file"
			class="sr-only"
			accept={acceptedTypes}
			multiple
			onchange={handleFileSelection}
			disabled={!canUpload}
			aria-label="Fotos auswählen"
			data-testid="photo-file-input"
		/>

		<!-- Other devices would open the same file dialog twice. -->
		<div class="hidden pointer-coarse:block">
			<input
				bind:this={cameraInput}
				type="file"
				class="sr-only"
				accept={acceptedTypes}
				capture="environment"
				onchange={handleFileSelection}
				disabled={!canUpload}
				aria-label="Foto aufnehmen"
				data-testid="photo-camera-input"
			/>
			<button
				type="button"
				class="mb-2 w-full rounded-lg p-3 text-sm font-semibold disabled:opacity-50"
				style="background: var(--glass); border: 1px solid var(--glass-border); color: var(--text-primary);"
				disabled={!canUpload}
				onclick={() => cameraInput?.click()}
				data-testid="photo-camera-button"
			>
				Foto aufnehmen
			</button>
		</div>

		<button
			bind:this={dropzone}
			type="button"
			class="w-full rounded-lg border-2 border-dashed p-4 text-center transition-colors"
			style="border-color: var(--glass-border); background: var(--glass); color: var(--text-secondary);"
			disabled={!canUpload}
			onclick={() => fileInput?.click()}
			ondragover={allowDrop}
			ondrop={handleDrop}
			data-testid="photo-dropzone"
		>
			{#if uploading && progress === null}
				<span class="text-sm font-medium">{currentFileName} wird vorbereitet …</span>
			{:else if uploading}
				<span class="block text-sm font-medium">{currentFileName}: {progress}%</span>
				<span
					class="mt-2 block h-2 overflow-hidden rounded-full"
					style="background: var(--glass-border);"
					role="progressbar"
					aria-valuenow={progress}
					aria-valuemin="0"
					aria-valuemax="100"
				>
					<span
						class="block h-full transition-[width]"
						style={`width: ${progress}%; background: var(--color-brand-500);`}
					></span>
				</span>
			{:else if !offline.online}
				<span class="text-sm font-medium">Foto-Upload benötigt eine Internetverbindung</span>
			{:else if remainingSlots === 0}
				<span class="text-sm font-medium">Alle vier Plätze sind belegt</span>
			{:else}
				<span class="block text-sm font-medium">Fotos auswählen</span>
				<span class="mt-1 block text-xs">
					JPEG, PNG oder WebP · große Fotos werden verkleinert · noch {slotLabel(remainingSlots)}
				</span>
			{/if}
		</button>
	{/if}

	{#if message}
		<p
			class="mt-2 text-xs"
			style={`color: ${messageKind === 'error' ? 'var(--color-error)' : 'var(--text-secondary)'};`}
			role={messageKind === 'error' ? 'alert' : 'status'}
			data-testid="photo-message"
		>
			{message}
		</p>
	{/if}
</section>

{#if photoToDelete}
	<ConfirmDialog
		heading="Foto löschen?"
		confirm_label="Foto löschen"
		onconfirm={removePhoto}
		onclose={handleDeleteAnswered}
	>
		<p>Foto {photoToDelete.sort_order + 1} wird endgültig gelöscht.</p>
	</ConfirmDialog>
{/if}

{#if selectedPhoto}
	<dialog
		bind:this={photoDialog}
		{@attach (element) => element.showModal()}
		{@attach absorbDoubleClick}
		class="m-auto max-h-none max-w-none bg-transparent p-4 backdrop:bg-black/80"
		aria-label="Fotoansicht"
		onclose={() => (selectedPhoto = null)}
		data-testid="photo-dialog"
	>
		<div class="relative max-h-full max-w-4xl">
			<button
				type="button"
				class="absolute right-2 top-2 z-10 rounded-md px-3 py-2 text-sm font-semibold cursor-pointer"
				style="background: rgb(0 0 0 / 75%); color: white;"
				onclick={() => photoDialog?.close()}
				aria-label="Vergrößerte Fotoansicht schließen"
			>
				Schließen
			</button>
			<img
				src={selectedPhoto.content_url}
				alt="Vergrößertes eigenes Foto des Sammlungsexemplars"
				class="max-h-[90dvh] max-w-full rounded-lg object-contain"
			/>
		</div>
	</dialog>
{/if}
