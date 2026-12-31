import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
	plugins: [react(), tailwindcss()],
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
			// Use the shared package's TypeScript source directly in dev and build.
			'@clip-editor/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
		},
	},
	server: {
		port: 5180,
		strictPort: true,
		proxy: { '/api': { target: `http://localhost:${process.env.API_PORT || 8090}` } },
	},
});
