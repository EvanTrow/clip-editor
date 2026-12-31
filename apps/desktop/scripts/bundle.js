// Bundles the main process (with the whole server in it) and the preload script into dist.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const shared = { bundle: true, platform: 'node', target: 'node22', external: ['electron'], logLevel: 'warning' };
await Promise.all([
	build({ ...shared, entryPoints: [at('src/main.ts')], outfile: at('dist/main.js'), format: 'esm' }),
	// A sandboxed page's preload script has to be CommonJS.
	build({ ...shared, entryPoints: [at('src/preload.ts')], outfile: at('dist/preload.cjs'), format: 'cjs' }),
]);
