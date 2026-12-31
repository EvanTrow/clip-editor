import { useCallback, useState } from 'react';

/** The size of an element, as it changes. */
export function useSize(): [(element: HTMLElement | null) => (() => void) | undefined, { width: number; height: number }] {
	const [size, setSize] = useState({ width: 0, height: 0 });
	const ref = useCallback((element: HTMLElement | null) => {
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => setSize({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return [ref, size];
}
