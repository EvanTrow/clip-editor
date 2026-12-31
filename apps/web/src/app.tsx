import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CpuIcon, XIcon, ZapIcon } from 'lucide-react';
import type { EncoderInfo } from '@clip-editor/shared';
import { Button } from '@/components/ui/button';
import { Editor } from '@/features/editor';
import { OpenScreen } from '@/features/open-screen';
import { useClip } from '@/features/use-clip';
import { useSettings } from '@/features/use-settings';
import { apiFetch } from '@/lib/api';

export function App() {
	const { settings, error, update } = useSettings();
	const { open, clip, jobs, openFile, close, addJob } = useClip();
	const encoders = useQuery({ queryKey: ['encoders'], queryFn: () => apiFetch<EncoderInfo>('encoders') });
	const dropping = useFileDrop((file) => void openFile(file));

	return (
		<div className='flex h-dvh flex-col overflow-y-auto lg:overflow-hidden'>
			<header className='flex h-12 shrink-0 items-center gap-3 border-b bg-sidebar px-4 text-sm'>
				<img src='/favicon.svg' alt='' className='size-6' />
				<span className='shrink-0 font-semibold'>Clip Editor</span>
				{open && (
					<>
						<span className='min-w-0 truncate text-muted-foreground'>{clip?.name ?? open.name}</span>
						<Button variant='ghost' size='sm' onClick={close}>
							<XIcon /> Close
						</Button>
					</>
				)}
				{encoders.data && (
					<span className='ml-auto hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex'>
						{encoders.data.gpu ? <ZapIcon className='size-3.5 text-success' /> : <CpuIcon className='size-3.5' />}
						{encoders.data.gpu ?? 'No GPU, using the CPU'}
					</span>
				)}
			</header>
			{error ? (
				<p className='m-auto p-6 text-sm text-destructive'>The server can’t be reached: {error.message}</p>
			) : !settings ? null : open ? (
				<Editor key={open.localUrl ?? open.id} {...{ open, clip, jobs, addJob, settings, update }} />
			) : (
				<OpenScreen onOpen={(file) => void openFile(file)} />
			)}
			{dropping && (
				<div className='pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-4 border-primary bg-background/80 text-lg font-semibold'>
					Drop to open
				</div>
			)}
		</div>
	);
}

/** Takes files dropped anywhere on the page. Returns whether one is being dragged over it. */
function useFileDrop(onFile: (file: File) => void): boolean {
	const [dropping, setDropping] = useState(false);
	useEffect(() => {
		const hasFile = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
		const over = (e: DragEvent) => {
			if (!hasFile(e)) return;
			e.preventDefault();
			setDropping(true);
		};
		// Leaving the window has nothing to go to; moving between elements does.
		const leave = (e: DragEvent) => e.relatedTarget === null && setDropping(false);
		const drop = (e: DragEvent) => {
			if (!hasFile(e)) return;
			e.preventDefault();
			setDropping(false);
			const file = e.dataTransfer?.files[0];
			if (file) onFile(file);
		};
		window.addEventListener('dragover', over);
		window.addEventListener('dragleave', leave);
		window.addEventListener('drop', drop);
		return () => {
			window.removeEventListener('dragover', over);
			window.removeEventListener('dragleave', leave);
			window.removeEventListener('drop', drop);
		};
	});
	return dropping;
}
