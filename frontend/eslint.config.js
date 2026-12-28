import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';

export default ts.config(
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs['flat/recommended'],
	{
		languageOptions: {
			globals: {
				...globals.browser,
				...globals.node
			}
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				parser: ts.parser
			}
		}
	},
	{
		rules: {
			'no-console': 'warn',
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
			]
		}
	},
	{
		// `apiFetch` renews an expired session, which every request to the API may run into.
		files: ['src/lib/api/**/*.ts'],
		ignores: ['src/lib/api/session.ts'],
		rules: {
			'no-restricted-globals': ['error', { name: 'fetch', message: 'Use apiFetch instead.' }]
		}
	},
	{
		ignores: [
			'build/',
			'.svelte-kit/',
			'dist/',
			'node_modules/',
			'coverage/',
			'playwright-report/',
			'test-results/',
			'test-results-mobile/',
			'test-results-update/',
			'.pwa-builds/',
			'.lighthouseci/'
		]
	}
);
