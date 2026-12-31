import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Settings, SettingsPatch } from '@clip-editor/shared';
import { apiFetch } from '@/lib/api';

const KEY = ['settings'];
const DELAY = 400;

// Changes wait a moment, so dragging the crop around doesn't save every step.
let pending: SettingsPatch = {};
let timer: ReturnType<typeof setTimeout> | undefined;

function save() {
	clearTimeout(timer);
	if (Object.keys(pending).length === 0) return;
	const body = JSON.stringify(pending);
	pending = {};
	// `keepalive`: it still arrives when the page is being closed.
	void fetch('/api/settings', {
		method: 'PATCH',
		headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' },
		body,
		keepalive: true,
	}).catch(() => undefined);
}
window.addEventListener('pagehide', save);

/** The saved settings, and a way to change them. Changes show at once and are saved on the server. */
export function useSettings(): { settings: Settings | undefined; error: Error | null; update: (patch: SettingsPatch) => void } {
	const client = useQueryClient();
	const { data, error } = useQuery({ queryKey: KEY, queryFn: () => apiFetch<Settings>('settings') });
	const update = useCallback(
		(patch: SettingsPatch) => {
			client.setQueryData<Settings>(KEY, (old) => old && { ...old, ...patch });
			pending = { ...pending, ...patch };
			clearTimeout(timer);
			timer = setTimeout(save, DELAY);
		},
		[client]
	);
	return { settings: data, error, update };
}
