import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Texts of the API and of the browser are English. `errorMessage` picks a German one. */
const RAW_MESSAGE =
	/\b(?:cause|caught|error|err|e|apiError|reason|known)(?:\s+as\s+[^)]*\))?\??\.message\b/;
const componentFiles = globSync('src/**/*.{svelte,svelte.ts}').map((file) =>
	file.replaceAll('\\', '/')
);

describe('messages of errors', () => {
	it.each(componentFiles)('%s does not show the message of an error directly', (file) => {
		expect(readFileSync(file, 'utf8')).not.toMatch(RAW_MESSAGE);
	});

	it.each([
		'cause instanceof Error ? cause.message : x',
		'(cause as ReportError).message',
		'page.error?.message'
	])('would find %s', (code) => {
		expect(code).toMatch(RAW_MESSAGE);
	});
});

describe('colours', () => {
	const css = readFileSync('src/app.css', 'utf8');
	const definedIn = (code: string) => new Set(code.match(/--[\w-]+(?=\s*:)/g));
	const themeVariables = definedIn(css);
	/** A QR code, a logo of another company and the areas behind pictures look the same in both themes. */
	const FIXED = /(TwoFactorSettings|SignInMethods|SeriesLogo|IssueCover)\.svelte$/;
	const pages = componentFiles.filter((file) => file.endsWith('.svelte'));

	it.each(pages.filter((file) => !FIXED.test(file)))(
		'%s leaves its colours to the theme',
		(file) => {
			expect(readFileSync(file, 'utf8')).not.toMatch(/#[\da-f]{6}\b|rgba\(/i);
		}
	);

	// The grey, red or green of Tailwind fits only one of the two themes.
	it.each(pages)('%s has no text in a fixed shade', (file) => {
		expect(readFileSync(file, 'utf8')).not.toMatch(/\btext-[a-z]+-\d{2,3}\b/);
	});

	it.each(pages)('%s uses only variables that exist', (file) => {
		const code = readFileSync(file, 'utf8');
		const own = definedIn(code);
		// A name that ends in a hyphen is put together at runtime.
		const used = [...code.matchAll(/\((--[\w-]*\w)[),]/g)].map(([, name]) => name);
		expect(used.filter((name) => !themeVariables.has(name) && !own.has(name))).toEqual([]);
	});
});
