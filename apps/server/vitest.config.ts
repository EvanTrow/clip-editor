import { defineProject } from 'vitest/config';

export default defineProject({
	resolve: { conditions: ['development'] },
	test: {
		name: 'server',
		include: ['src/**/*.test.ts'],
		environment: 'node',
	},
});
