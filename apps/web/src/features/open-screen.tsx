import { useRef } from 'react';
import { FilmIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { desktop } from '@/lib/desktop';

/** Shown until there's a clip. Dropping a file works anywhere on the page. */
export function OpenScreen({ onOpen }: { onOpen: (file: File) => void }) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<main className='flex flex-1 items-center justify-center p-6'>
			<div className='flex w-full max-w-xl flex-col items-center gap-4 rounded-xl border-2 border-dashed p-12 text-center'>
				<FilmIcon className='size-10 text-primary' />
				<h1 className='text-xl font-semibold'>Drop a clip here</h1>
				<p className='max-w-sm text-sm text-muted-foreground'>
					{desktop
						? 'MP4, MKV, MOV and other recordings. The original file is never changed.'
						: 'MP4, MKV, MOV and other recordings. You can start editing while it uploads.'}
				</p>
				<Button size='lg' onClick={() => input.current?.click()}>
					Choose a file
				</Button>
				<input
					ref={input}
					type='file'
					accept='video/*,.mkv,.flv,.ts'
					className='hidden'
					aria-label='Clip'
					onChange={(e) => {
						const file = e.target.files?.[0];
						e.target.value = '';
						if (file) onOpen(file);
					}}
				/>
			</div>
		</main>
	);
}
