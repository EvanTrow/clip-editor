import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.txt', '.svg']);

interface CachedFile {
	key: string;
	body: Buffer;
	gzip: Buffer | null;
	etag: string;
}

/** Paths the web app never answers: the API has its own handlers (and its own 404s). */
const isReserved = (p: string) => p === '/api' || p.startsWith('/api/');

/**
 * Serves the built web app (`apps/web/dist`) in production, so one container is the whole app.
 * - Hashed files under /assets/ are cached for a year; everything else is revalidated, so a new build shows at once.
 * - Any other path gets index.html (the app's own router handles it), except a missing /assets/ file, which is a 404
 *   rather than HTML served as a script.
 * - Files are read once and kept in memory, gzipped when that helps: the build is a few megabytes.
 */
export function serveWebApp(root: string): MiddlewareHandler {
	const base = path.resolve(root);
	const cache = new Map<string, CachedFile>();

	async function load(file: string): Promise<CachedFile | null> {
		const info = await stat(file).catch(() => null);
		if (!info?.isFile()) return null;
		const key = `${info.size}:${info.mtimeMs}`;
		const hit = cache.get(file);
		if (hit?.key === key) return hit;
		const body = await readFile(file);
		const zipped = COMPRESSIBLE.has(path.extname(file)) && body.length > 1024 ? gzipSync(body) : null;
		const entry: CachedFile = {
			key,
			body,
			gzip: zipped && zipped.length < body.length ? zipped : null,
			etag: `"${createHash('sha1').update(body).digest('base64url').slice(0, 20)}"`,
		};
		cache.set(file, entry);
		return entry;
	}

	return async (c, next) => {
		if ((c.req.method !== 'GET' && c.req.method !== 'HEAD') || isReserved(c.req.path)) return next();
		let rel: string;
		try {
			rel = decodeURIComponent(c.req.path);
		} catch {
			rel = '/';
		}
		const asset = rel.startsWith('/assets/');
		const candidate = path.resolve(base, `.${rel}`);
		const inside = candidate.startsWith(base + path.sep);
		let file = inside ? candidate : null;
		let entry = file ? await load(file) : null;
		if (!entry) {
			if (asset) return c.text('Not found', 404);
			file = path.join(base, 'index.html');
			entry = await load(file);
			if (!entry) return next();
		}

		c.header('Content-Type', TYPES[path.extname(file!)] ?? 'application/octet-stream');
		c.header('Cache-Control', asset ? 'public, max-age=31536000, immutable' : 'no-cache');
		c.header('ETag', entry.etag);
		c.header('X-Content-Type-Options', 'nosniff');
		c.header('Referrer-Policy', 'same-origin');
		if (entry.gzip) c.header('Vary', 'Accept-Encoding');
		if (c.req.header('if-none-match') === entry.etag) return c.body(null, 304);
		if (entry.gzip && /\bgzip\b/.test(c.req.header('accept-encoding') ?? '')) {
			c.header('Content-Encoding', 'gzip');
			return c.body(new Uint8Array(entry.gzip));
		}
		return c.body(new Uint8Array(entry.body));
	};
}
