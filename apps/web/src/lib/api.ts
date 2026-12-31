export class ApiError extends Error {
	readonly status: number;
	readonly details: unknown;

	constructor(status: number, message: string, details?: unknown) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.details = details;
	}
}

export interface ApiFetchOptions {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	body?: unknown;
	signal?: AbortSignal;
	/** Statuses (besides 2xx) whose JSON body should be returned instead of thrown. */
	acceptStatus?: number[];
}

/**
 * JSON fetch wrapper for the Clip Editor API. Sends the `X-Requested-With` header the server's
 * check against other websites requires. Throws `ApiError` on non-2xx responses.
 */
export async function apiFetch<T>(path: string, { method = 'GET', body, signal, acceptStatus = [] }: ApiFetchOptions = {}): Promise<T> {
	const res = await fetch(path.startsWith('/') ? path : `/api/${path}`, {
		method,
		signal,
		credentials: 'same-origin',
		headers: {
			Accept: 'application/json',
			'X-Requested-With': 'fetch',
			...(body !== undefined && { 'Content-Type': 'application/json' }),
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

	const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
	const data: unknown = isJson ? await res.json() : await res.text();

	if (!res.ok && !acceptStatus.includes(res.status)) {
		const message =
			typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string'
				? data.message
				: `Request failed (${res.status})`;
		throw new ApiError(res.status, message, data);
	}

	return data as T;
}
