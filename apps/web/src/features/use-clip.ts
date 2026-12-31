import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Clip, ExportJob, ServerEvent } from '@clip-editor/shared';
import { ApiError, apiFetch } from '@/lib/api';
import { desktop } from '@/lib/desktop';
import { uploadFile } from '@/lib/upload';

export interface OpenClip {
	/** Null until the server knows about it. */
	id: string | null;
	name: string;
	/** The file itself, to play it before the server has a preview. Null after a reload. */
	localUrl: string | null;
	uploaded: number;
	size: number;
}

const clipInUrl = () => new URLSearchParams(location.search).get('clip');
function rememberClip(id: string | null) {
	// In the address, so a reload comes back to the same clip.
	history.replaceState(null, '', id ? `?clip=${encodeURIComponent(id)}` : location.pathname);
}

/** The clip being edited: opening, uploading and closing it, and what the server says about it. */
export function useClip() {
	const [open, setOpen] = useState<OpenClip | null>(() => {
		const id = clipInUrl();
		return id ? { id, name: '', localUrl: null, uploaded: 0, size: 0 } : null;
	});
	const [clip, setClip] = useState<Clip | null>(null);
	const [jobs, setJobs] = useState<ExportJob[]>([]);
	const upload = useRef<AbortController | null>(null);

	const reset = useCallback(() => {
		upload.current?.abort();
		upload.current = null;
		rememberClip(null);
		setOpen((old) => {
			if (old?.localUrl) URL.revokeObjectURL(old.localUrl);
			return null;
		});
		setClip(null);
		setJobs([]);
	}, []);

	const openFile = useCallback(
		async (file: File) => {
			reset();
			const abort = new AbortController();
			upload.current = abort;
			setOpen({ id: null, name: file.name, localUrl: URL.createObjectURL(file), uploaded: 0, size: file.size });
			const fresh = <T>(change: (old: OpenClip) => T) => setOpen((old) => (old && !abort.signal.aborted ? { ...old, ...change(old) } : old));
			try {
				if (desktop) {
					const id = await desktop.openFile(file);
					if (abort.signal.aborted) return void apiFetch(`clips/${id}`, { method: 'DELETE' });
					rememberClip(id);
					return fresh(() => ({ id, uploaded: file.size }));
				}
				const { id } = await apiFetch<Clip>('clips', { method: 'POST', body: { name: file.name, size: file.size } });
				if (abort.signal.aborted) return void apiFetch(`clips/${id}`, { method: 'DELETE' });
				rememberClip(id);
				fresh(() => ({ id }));
				await uploadFile(id, file, (uploaded) => fresh(() => ({ uploaded })), abort.signal);
			} catch (err) {
				if (abort.signal.aborted) return;
				toast.error(err instanceof Error ? err.message : 'The clip couldn’t be opened');
				reset();
			}
		},
		[reset]
	);

	const id = open?.id ?? null;
	const close = useCallback(() => {
		if (id) void apiFetch(`clips/${id}`, { method: 'DELETE' }).catch(() => undefined);
		reset();
	}, [id, reset]);

	const addJob = useCallback((job: ExportJob) => setJobs((old) => (old.some((j) => j.id === job.id) ? old : [...old, job])), []);

	useEffect(() => {
		if (!id) return;
		const events = new EventSource(`/api/events?clip=${encodeURIComponent(id)}`);
		events.onmessage = (message: MessageEvent<string>) => {
			const event = JSON.parse(message.data) as ServerEvent;
			if (event.type === 'export') setJobs((old) => [...old.filter((j) => j.id !== event.job.id), event.job]);
			// An upload that a reload cut off can't go on: the page no longer has the file.
			else if (event.clip.state === 'uploading' && !upload.current) {
				toast.error('The upload was interrupted. Open the clip again.');
				void apiFetch(`clips/${id}`, { method: 'DELETE' }).catch(() => undefined);
				reset();
			} else setClip(event.clip);
		};
		// It reconnects by itself, unless the clip is gone.
		events.onerror = () =>
			void apiFetch(`clips/${id}`).catch((err: unknown) => {
				if (!(err instanceof ApiError && err.status === 404)) return;
				events.close();
				toast.info('That clip isn’t open on the server any more');
				reset();
			});
		return () => events.close();
	}, [id, reset]);

	return { open, clip, jobs, openFile, close, addJob };
}
