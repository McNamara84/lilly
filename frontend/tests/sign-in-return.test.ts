import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptOfflineSessionEnd, changeOfflineSession } from '#lib/offline/session.js';
import {
	rememberOAuthReturn,
	requireSignIn,
	safeReturnPath,
	takeOAuthReturn,
	withReturnPath
} from '#lib/utils/sign-in-return.js';

const mocks = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => `/${path}` }));

beforeEach(() => {
	vi.clearAllMocks();
	sessionStorage.clear();
	localStorage.clear();
	window.history.replaceState({}, '', '/');
});

describe('safeReturnPath', () => {
	it.each([
		['/', '/'],
		['/collection/add?series=maddrax', '/collection/add?series=maddrax'],
		['/collection?q=a%26b', '/collection?q=a%26b'],
		['/trades/5#top', '/trades/5'],
		['/loginhelp', '/loginhelp']
	])('accepts %s', (value, expected) => expect(safeReturnPath(value)).toBe(expected));

	it.each([
		null,
		'',
		'collection',
		'https://evil.example',
		'//evil.example',
		'//',
		'/\\evil.example',
		'/\t/evil.example',
		'/.//evil.example',
		'/x/..//evil.example',
		'javascript:alert(1)',
		'/login',
		'/login?return_to=/trades',
		'/register',
		'/api/v1/auth/me',
		'/media/x'
	])('refuses %j', (value) => expect(safeReturnPath(value)).toBeNull());
});

describe('withReturnPath', () => {
	it('keeps the whole query of the target', () => {
		expect(withReturnPath('login', '/collection?q=a&sort=title')).toBe(
			'/login?return_to=%2Fcollection%3Fq%3Da%26sort%3Dtitle'
		);
		expect(withReturnPath('register', '/trades/5')).toBe('/register?return_to=%2Ftrades%2F5');
	});

	it.each([null, '/', '/?oauth=success', 'https://evil.example', '/login?return_to=/trades'])(
		'adds nothing for %j',
		(target) => expect(withReturnPath('login', target)).toBe('/login')
	);
});

describe('requireSignIn', () => {
	it('replaces the protected page and remembers its address', () => {
		window.history.replaceState({}, '', '/collection/add?series=maddrax');
		requireSignIn();
		expect(mocks.goto.mock.calls).toEqual([
			['/login?return_to=%2Fcollection%2Fadd%3Fseries%3Dmaddrax', { replace: true }]
		]);
	});

	it('keeps the target when a page checks again while the sign-in opens', () => {
		window.history.replaceState({}, '', '/login?return_to=%2Ftrades');
		requireSignIn();
		expect(mocks.goto).not.toHaveBeenCalled();
	});

	describe('keeps the pages of a member from the next person', () => {
		const PLAIN = [['/login', { replace: true }]];
		const WITH_TARGET = [['/login?return_to=%2Fmessages%2F7', { replace: true }]];

		beforeEach(() => window.history.replaceState({}, '', '/messages/7'));
		afterEach(() => vi.unstubAllGlobals());

		it('after signing out in this tab', () => {
			changeOfflineSession(5, false);
			changeOfflineSession(5, true);
			requireSignIn();
			expect(mocks.goto.mock.calls).toEqual(PLAIN);
		});

		it('after signing out in another tab', () => {
			changeOfflineSession(5, false);
			const version = localStorage.getItem('lilly-offline-session')!;
			acceptOfflineSessionEnd(5, version, 'blocked:5:other-tab');
			requireSignIn();
			expect(mocks.goto.mock.calls).toEqual(PLAIN);
		});

		it('but not after the session has merely expired', () => {
			changeOfflineSession(5, true);
			changeOfflineSession(6, false);
			requireSignIn();
			expect(mocks.goto.mock.calls).toEqual(WITH_TARGET);
		});

		it.each([
			['navigate', WITH_TARGET],
			['back_forward', PLAIN],
			['reload', PLAIN]
		])('when the browser loads the page after the sign-out (%s)', async (type, expected) => {
			changeOfflineSession(5, true);
			vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] });
			vi.resetModules();
			(await import('#lib/utils/sign-in-return.js')).requireSignIn();
			expect(mocks.goto.mock.calls).toEqual(expected);
		});
	});
});

describe('return after Google or GitHub', () => {
	it('is read only once', () => {
		rememberOAuthReturn('/trades/5');
		expect(takeOAuthReturn()).toBe('/trades/5');
		expect(takeOAuthReturn()).toBeNull();
	});

	it('forgets an older target', () => {
		rememberOAuthReturn('/trades/5');
		rememberOAuthReturn(null);
		expect(takeOAuthReturn()).toBeNull();
	});

	it('keeps an older target while an identity is linked on the way', () => {
		rememberOAuthReturn('/trades/5');
		rememberOAuthReturn('/oauth/link');
		expect(takeOAuthReturn()).toBe('/trades/5');
	});

	it('checks a remembered target again', () => {
		rememberOAuthReturn('/trades/5');
		sessionStorage.setItem(sessionStorage.key(0)!, '//evil.example');
		expect(takeOAuthReturn()).toBeNull();
	});
});
