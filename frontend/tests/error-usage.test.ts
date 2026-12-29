import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Texts of the API and of the browser are English. `errorMessage` picks a German one. */
const RAW_MESSAGE =
	/\b(?:cause|caught|error|err|e|apiError|reason|known)(?:\s+as\s+[^)]*\))?\??\.message\b/;
const componentFiles = globSync('src/**/*.{svelte,svelte.ts}')
	.map((file) => file.replaceAll('\\', '/'))
	.filter((file) => !/routes\/admin\/|components\/admin\//.test(file));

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
