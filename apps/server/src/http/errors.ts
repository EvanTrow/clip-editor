import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';

/** An error with a JSON body `{ message, details? }`; the app's error handler turns it into the response. */
export class ApiError extends HTTPException {
	constructor(
		status: ContentfulStatusCode,
		message: string,
		readonly details?: unknown
	) {
		super(status, { message });
	}
}

/** Reads and validates a JSON body, answering 400 with the zod issues when it doesn't match. */
export async function parseJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
	let body: unknown;
	try {
		body = await c.req.json();
	} catch {
		throw new ApiError(400, 'Request body must be JSON');
	}
	const result = schema.safeParse(body);
	if (!result.success) {
		const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
		// One problem (the usual case, e.g. a name Windows can't have): say it, rather than a bare "Invalid request".
		throw new ApiError(400, issues.length === 1 ? issues[0]!.message : 'Invalid request', issues);
	}
	return result.data;
}

/** Validates the query string with `schema`; a 400 naming the problem when it doesn't fit. */
export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
	const result = schema.safeParse(c.req.query());
	if (!result.success) {
		const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
		throw new ApiError(400, issues.length === 1 ? `${issues[0]!.path}: ${issues[0]!.message}` : 'Invalid request', issues);
	}
	return result.data;
}
