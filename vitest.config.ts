import { defineConfig } from 'vitest/config';

// Runs the test projects of every workspace that has tests.
export default defineConfig({
	test: {
		projects: ['packages/shared', 'apps/server', 'apps/web'],
	},
});
