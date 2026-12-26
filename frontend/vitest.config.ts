import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
	viteConfig,
	defineConfig({
		resolve: {
			conditions: ['browser']
		},
		test: {
			include: ['src/**/*.{test,spec}.{js,ts}', 'tests/**/*.{test,spec}.{js,ts}'],
			environment: 'jsdom',
			globals: true,
			setupFiles: ['./vitest-setup.ts'],
			// CI runs in UTC, where a missing conversion to local time would go unnoticed.
			env: { TZ: 'Europe/Berlin' },
			coverage: {
				provider: 'v8',
				reporter: ['text', 'lcov', 'html', 'json-summary'],
				include: ['src/**/*.{ts,svelte}', 'test-support/**/*.ts'],
				exclude: ['src/**/*.test.ts', 'src/**/*.spec.ts', 'src/app.html'],
				// Quality policy: `npm run test:coverage` fails below these values, locally and in CI.
				// See CONTRIBUTING.md#coverage-policy before changing them.
				thresholds: { statements: 70, branches: 70, functions: 70, lines: 70 }
			}
		}
	})
);
