import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const root = new URL('../../../', import.meta.url);
// In development the server reads the repo-root .env. In Docker, variables come from the environment.
const rootEnvFile = fileURLToPath(new URL('.env', root));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

// Empty strings in .env count as unset.
const unset = (v: unknown) => (v === '' ? undefined : v);
const optional = z.preprocess(unset, z.string().trim().min(1).optional());

const EnvSchema = z.object({
	NODE_ENV: z.string().default('development'),
	PORT: z.preprocess(unset, z.coerce.number().int().min(0).default(8080)),
	/** The API's port in development, where Vite serves the page and PORT may be meant for it. vite.config.ts goes to this one. */
	API_PORT: z.preprocess(unset, z.coerce.number().int().min(0).default(8090)),
	/** Where settings.json and the clips being worked on are kept. */
	DATA_DIR: z.preprocess(unset, z.string().default(fileURLToPath(new URL('.data', root)))),
	/** FFmpeg (ffprobe must be next to it). Found on the PATH when unset. */
	FFMPEG_PATH: optional,
	/** Which graphics card to use. `auto` takes the first one that works; the CPU is always there to fall back on. */
	HWACCEL: z.preprocess(unset, z.enum(['auto', 'nvidia', 'intel', 'amd', 'cpu']).default('auto')),
	/** The built web app (`apps/web/dist`). Unset in development, where Vite serves it. */
	WEB_ROOT: optional,
});

export function loadEnv(source: NodeJS.ProcessEnv = process.env) {
	const parsed = EnvSchema.safeParse(source);
	if (parsed.success) return parsed.data;
	throw new Error(`Invalid environment:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
}
