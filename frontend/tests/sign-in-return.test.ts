import { beforeEach, describe, expect, it, vi } from 'vitest';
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
