/** Prints `[module] …`, except in tests. */
export function createLogger(module: string) {
	const write =
		(level: 'log' | 'warn' | 'error') =>
		(...args: unknown[]) => {
			if (process.env.NODE_ENV !== 'test') console[level](`[${module}]`, ...args);
		};
	return { log: write('log'), warn: write('warn'), error: write('error') };
}
