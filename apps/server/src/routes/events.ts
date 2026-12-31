import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ServerEvent } from '@clip-editor/shared';
import { ApiError } from '../http/errors.js';
import type { ClipStore } from '../services/clips.js';
import type { EventBus } from '../services/events.js';
import type { Exporter } from '../services/exports.js';

const KEEPALIVE_MS = 25_000;

/** `GET /api/events?clip=<id>`: a server-sent event stream of everything that happens to one clip. */
export function eventRoutes(bus: EventBus, clips: ClipStore, exporter: Exporter) {
	const app = new Hono();
	app.get('/', (c) => {
		const id = c.req.query('clip');
		if (!id) throw new ApiError(400, 'Which clip?');
		const { clip } = clips.get(id);
		c.header('Cache-Control', 'no-cache, no-transform');
		// Tells a reverse proxy in front (nginx and the like) not to buffer the stream.
		c.header('X-Accel-Buffering', 'no');

		return streamSSE(c, async (stream) => {
			// How things stand now comes first, so nothing is missed between loading the clip and listening.
			const queue: ServerEvent[] = [{ type: 'clip', clip }, ...exporter.forClip(id).map((job) => ({ type: 'export' as const, job }))];
			let wake: (() => void) | null = null;
			let open = true;
			const unsubscribe = bus.subscribe((event) => {
				if ((event.type === 'clip' ? event.clip.id : event.job.clipId) !== id) return;
				queue.push(event);
				wake?.();
			});
			stream.onAbort(() => {
				open = false;
				wake?.();
			});
			try {
				while (open) {
					while (queue.length) await stream.writeSSE({ data: JSON.stringify(queue.shift()) });
					// Wait for the next event or the keep-alive interval, whichever comes first.
					await new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, KEEPALIVE_MS);
						wake = () => {
							clearTimeout(timer);
							resolve();
						};
					});
					wake = null;
					if (open && !queue.length) await stream.write(': keep-alive\n\n');
				}
			} finally {
				unsubscribe();
			}
		});
	});
	return app;
}
