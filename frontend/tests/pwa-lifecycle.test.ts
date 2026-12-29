import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

function setServiceWorker(value?: object) {
	if (value) {
		Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value });
	} else {
		Reflect.deleteProperty(navigator, 'serviceWorker');
	}
}

describe('PWA lifecycle', () => {
	it('uses the registered editor state until successful persistence and ignores detached editors', async () => {
		const waiting = { postMessage: vi.fn() };
		setServiceWorker({
			ready: Promise.resolve({ waiting }),
			addEventListener: vi.fn((_type, callback) => callback())
		});
		const module = await import('#lib/offline/pwa.svelte.js');
		const editor = document.createElement('section');
		document.body.append(editor);
		const tracking = module.trackUnsavedChanges(editor, () => true);
		const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
		await module.activateWaitingServiceWorker();
		expect(waiting.postMessage).not.toHaveBeenCalled();
		tracking.update(() => false);
		await module.activateWaitingServiceWorker();
		expect(waiting.postMessage).toHaveBeenCalledOnce();
		tracking.update(() => true);
		editor.remove();
		await module.activateWaitingServiceWorker();
		expect(confirm).toHaveBeenCalledOnce();
		tracking.destroy();
	});
	beforeEach(() => {
		vi.resetModules();
		setServiceWorker();
		vi.spyOn(window, 'addEventListener');
	});

	afterEach(() => {
		for (const [type, listener, options] of vi.mocked(window.addEventListener).mock.calls)
			window.removeEventListener(type, listener, options);
		vi.useRealTimers();
		vi.restoreAllMocks();
		if (originalServiceWorker) {
			Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
		} else {
			Reflect.deleteProperty(navigator, 'serviceWorker');
		}
	});

	it('ignores input outside forms and allows an update after the dirty form is removed', async () => {
		const waiting = { postMessage: vi.fn() };
		setServiceWorker({
			ready: Promise.resolve({ waiting, addEventListener: vi.fn() }),
			addEventListener: vi.fn((_type, callback) => callback())
		});
		const module = await import('#lib/offline/pwa.svelte.js');
		module.initializePwaLifecycle();
		window.dispatchEvent(new Event('input'));
		document.body.dispatchEvent(new Event('input', { bubbles: true }));
		window.dispatchEvent(new Event('submit'));
		const form = document.createElement('form');
		document.body.append(form);
		form.dispatchEvent(new Event('input', { bubbles: true }));
		form.remove();
		const confirm = vi.spyOn(window, 'confirm');
		await module.activateWaitingServiceWorker();
		expect(confirm).not.toHaveBeenCalled();
		expect(waiting.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});

	it('tolerates registration failure and reports an untyped activation error', async () => {
		const ready = Promise.withResolvers<ServiceWorkerRegistration>();
		setServiceWorker({ ready: ready.promise });
		const module = await import('#lib/offline/pwa.svelte.js');
		module.initializePwaLifecycle();
		const activation = module.activateWaitingServiceWorker();
		ready.reject('registration unavailable');
		await activation;
		expect(module.getPwaState().updateAvailable).toBe(false);
		expect(module.getPwaState().updateError).toBe(
			'Die Aktualisierung ist fehlgeschlagen. Bitte versuche es erneut.'
		);
	});

	it('ignores updatefound if the installing worker already disappeared', async () => {
		const registration = Object.assign(new EventTarget(), { waiting: null, installing: null });
		setServiceWorker({ ready: Promise.resolve(registration) });
		const module = await import('#lib/offline/pwa.svelte.js');
		module.initializePwaLifecycle();
		await Promise.resolve();
		registration.dispatchEvent(new Event('updatefound'));
		expect(module.getPwaState().updateAvailable).toBe(false);
	});

	it('captures, invokes and clears the browser install prompt', async () => {
		const module = await import('#lib/offline/pwa.svelte.js');
		module.initializePwaLifecycle();
		module.initializePwaLifecycle();

		const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
			prompt: ReturnType<typeof vi.fn>;
			userChoice: Promise<{ outcome: 'accepted' }>;
		};
		event.prompt = vi.fn(async () => undefined);
		event.userChoice = Promise.resolve({ outcome: 'accepted' });
		window.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(module.getPwaState().canInstall).toBe(true);
		await module.promptInstall();
		expect(event.prompt).toHaveBeenCalledOnce();
		expect(module.getPwaState().canInstall).toBe(false);
		await expect(module.promptInstall()).resolves.toBeUndefined();

		window.dispatchEvent(event);
		window.dispatchEvent(new Event('appinstalled'));
		expect(module.getPwaState().canInstall).toBe(false);
	});

	it('detects an already waiting service worker', async () => {
		const registration = {
			waiting: { postMessage: vi.fn() },
			installing: null,
			addEventListener: vi.fn()
		};
		setServiceWorker({ ready: Promise.resolve(registration), controller: {} });
		const module = await import('#lib/offline/pwa.svelte.js');

		module.initializePwaLifecycle();
		await vi.waitFor(() => expect(module.getPwaState().updateAvailable).toBe(true));
		expect(registration.addEventListener).toHaveBeenCalledWith('updatefound', expect.any(Function));
	});

	it('detects a newly installed replacement worker', async () => {
		let updateFound: (() => void) | undefined;
		let stateChanged: (() => void) | undefined;
		const installing = {
			state: 'installing',
			addEventListener: vi.fn((_type: string, handler: () => void) => (stateChanged = handler))
		};
		const registration = {
			waiting: null,
			installing,
			addEventListener: vi.fn((_type: string, handler: () => void) => (updateFound = handler))
		};
		setServiceWorker({ ready: Promise.resolve(registration), controller: {} });
		const module = await import('#lib/offline/pwa.svelte.js');

		module.initializePwaLifecycle();
		await vi.waitFor(() => expect(updateFound).toBeTypeOf('function'));
		updateFound?.();
		stateChanged?.();
		expect(module.getPwaState().updateAvailable).toBe(false);
		installing.state = 'installed';
		stateChanged?.();

		expect(module.getPwaState().updateAvailable).toBe(true);
	});

	it('leaves workers alone when activation is unsupported or none is waiting', async () => {
		const moduleWithoutWorker = await import('#lib/offline/pwa.svelte.js');
		await expect(moduleWithoutWorker.activateWaitingServiceWorker()).resolves.toBeUndefined();

		vi.resetModules();
		setServiceWorker({
			ready: Promise.resolve({ waiting: null }),
			addEventListener: vi.fn()
		});
		const moduleWithoutUpdate = await import('#lib/offline/pwa.svelte.js');
		await expect(moduleWithoutUpdate.activateWaitingServiceWorker()).resolves.toBeUndefined();
	});

	it('asks a waiting worker to activate and waits for controllerchange', async () => {
		const waiting = { postMessage: vi.fn() };
		const serviceWorker = {
			ready: Promise.resolve({ waiting }),
			addEventListener: vi.fn((_type: string, handler: () => void) => handler())
		};
		setServiceWorker(serviceWorker);
		const module = await import('#lib/offline/pwa.svelte.js');

		await module.activateWaitingServiceWorker();

		expect(serviceWorker.addEventListener).toHaveBeenCalledWith(
			'controllerchange',
			expect.any(Function),
			{ once: true }
		);
		expect(waiting.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});

	it('keeps unsaved inputs protected after submission until the form is discarded', async () => {
		const waiting = { postMessage: vi.fn() };
		setServiceWorker({
			ready: Promise.resolve({ waiting, addEventListener: vi.fn() }),
			addEventListener: vi.fn((_type, callback) => callback())
		});
		const module = await import('#lib/offline/pwa.svelte.js');
		module.initializePwaLifecycle();
		const form = document.createElement('form');
		const input = document.createElement('input');
		form.append(input);
		document.body.append(form);
		input.dispatchEvent(new Event('input', { bubbles: true }));
		vi.spyOn(window, 'confirm').mockReturnValue(false);
		await module.activateWaitingServiceWorker();
		expect(waiting.postMessage).not.toHaveBeenCalled();
		form.dispatchEvent(new Event('submit', { bubbles: true }));
		await module.activateWaitingServiceWorker();
		expect(waiting.postMessage).not.toHaveBeenCalled();
		form.remove();
		await module.activateWaitingServiceWorker();
		expect(waiting.postMessage).toHaveBeenCalledWith('SKIP_WAITING');
	});

	it('reports a stalled update and removes its event listener without reloading', async () => {
		vi.useFakeTimers();
		const serviceWorker = {
			ready: Promise.resolve({ waiting: { postMessage: vi.fn() } }),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn()
		};
		setServiceWorker(serviceWorker);
		const module = await import('#lib/offline/pwa.svelte.js');
		const activation = module.activateWaitingServiceWorker();
		await vi.advanceTimersByTimeAsync(15000);
		await activation;
		expect(module.getPwaState().updateError).toContain('erneut');
		expect(serviceWorker.removeEventListener).toHaveBeenCalledWith(
			'controllerchange',
			expect.any(Function)
		);
	});
});
