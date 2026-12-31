import { fileURLToPath, URL } from 'node:url';
import { defineProject } from 'vitest/config';

// Unit tests for pure web logic (no DOM).
export default defineProject({
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
			'@clip-editor/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
		},
	},
	test: {
		name: 'web',
		include: ['src/**/*.test.ts'],
		environment: 'node',
	},
});
