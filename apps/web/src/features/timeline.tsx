import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircleIcon } from 'lucide-react';
import type { ClipTrack, Waveform } from '@clip-editor/shared';
import { Checkbox } from '@/components/ui/checkbox';
import { apiFetch } from '@/lib/api';
import { formatTime, tickStep } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Player } from './player';
import { useSize } from './use-size';

export interface TimelineProps {
	clipId: string | null;
	player: Player;
	duration: number;
	fps: number;
	tracks: ClipTrack[];
	/** What stands in for the tracks when there are none. */
	noTracks: string;
	/** The tracks that are off, whether by choice or for being a mix. */
	muted: readonly number[];
	onMute: (index: number, muted: boolean) => void;
	start: number;
	end: number;
	onTrim: (start: number, end: number) => void;
}

const LABELS = 'w-36 shrink-0';
const trackName = (tracks: ClipTrack[], index: number) => tracks.find((t) => t.index === index)?.title ?? `Track ${index + 1}`;

/** The clip's sound, one lane per track, with the trim handles and the playhead across all of them. */
export function Timeline({ clipId, player, duration, fps, tracks, noTracks, muted, onMute, start, end, onTrim }: TimelineProps) {
	const [ref, { width }] = useSize();
	const area = useRef<HTMLDivElement>(null);
	const percent = (time: number) => `${duration ? (Math.min(time, duration) / duration) * 100 : 0}%`;
	const step = tickStep(duration, width);
	const ticks = width && duration ? Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step) : [];

	/** Follows the pointer until it's let go, telling `move` the time it's at. */
	const drag = (event: ReactPointerEvent<HTMLElement>, move: (time: number) => void) => {
		if (event.button !== 0 || !area.current || !duration) return;
		event.preventDefault();
		event.stopPropagation();
		const target = event.currentTarget;
		const box = area.current.getBoundingClientRect();
		const at = (x: number) => move(Math.max(0, Math.min(1, (x - box.left) / box.width)) * duration);
		target.setPointerCapture(event.pointerId);
		target.focus({ preventScroll: true });
		at(event.clientX);
		const follow = (e: PointerEvent) => at(e.clientX);
		const stop = () => {
			target.removeEventListener('pointermove', follow);
			target.removeEventListener('pointerup', stop);
			target.removeEventListener('pointercancel', stop);
		};
		target.addEventListener('pointermove', follow);
		target.addEventListener('pointerup', stop);
		target.addEventListener('pointercancel', stop);
	};
	/** Moves a handle, showing the frame it's on. */
	const trim = (which: 'start' | 'end') => (time: number) => {
		player.pause();
		player.seek(which === 'end' ? Math.max(0, time - 0.5 / fps) : time);
		if (which === 'start') onTrim(time, end);
		else onTrim(start, time);
	};

	return (
		<div className='flex min-h-0 select-none'>
			<div className={cn(LABELS, 'pt-6')}>
				{tracks.map((t) => {
					const on = !muted.includes(t.index);
					const mix = t.mixOf && `${t.mixOf.length > 1 ? 'Mix of' : 'Same as'} ${t.mixOf.map((i) => i + 1).join(' + ')}`;
					return (
						<label key={t.index} className='flex h-14 cursor-pointer items-center gap-2 border-t px-3 text-sm'>
							<Checkbox checked={on} onCheckedChange={(value) => onMute(t.index, value !== true)} />
							<span className='min-w-0'>
								<span className={cn('block truncate', !on && 'text-muted-foreground line-through')} title={t.title ?? undefined}>
									{trackName(tracks, t.index)}
								</span>
								{mix && (
									<span
										className='block truncate text-[11px] text-muted-foreground'
										title={`All of its sound is also in ${t.mixOf!.map((i) => trackName(tracks, i)).join(' and ')}, so it’s off to keep that from playing twice.`}
									>
										{mix}
									</span>
								)}
							</span>
						</label>
					);
				})}
				{tracks.length === 0 && <p className='flex h-14 items-center border-t px-3 text-sm text-muted-foreground'>{noTracks}</p>}
			</div>
			<div className='min-w-0 flex-1 pr-4'>
				<div ref={ref}>
					<div ref={area} className='relative cursor-pointer touch-none' onPointerDown={(e) => drag(e, (time) => player.seek(time))}>
						<div className='relative h-6 overflow-hidden text-[11px] text-muted-foreground tabular-nums'>
							{ticks.map((t) => (
								<span key={t} className='absolute bottom-0 h-full border-l pl-1' style={{ left: percent(t) }}>
									{formatTime(t).replace(step < 1 ? /$^/ : /\.00$/, '')}
								</span>
							))}
						</div>
						{tracks.map((t) => (
							<div key={t.index} className='h-14 border-t bg-card'>
								{clipId && t.ready ? (
									<Wave clipId={clipId} index={t.index} duration={duration} width={width} off={muted.includes(t.index)} />
								) : (
									<LoaderCircleIcon className='m-5 size-4 animate-spin text-muted-foreground' />
								)}
							</div>
						))}
						{tracks.length === 0 && <div className='h-14 border-t bg-card' />}

						<div className='pointer-events-none absolute top-6 bottom-0 left-0 bg-background/75' style={{ width: percent(start) }} />
						<div className='pointer-events-none absolute top-6 right-0 bottom-0 bg-background/75' style={{ left: percent(end) }} />
						<Handle
							which='start'
							time={start}
							left={percent(start)}
							{...{ duration, fps }}
							onDrag={(e) => drag(e, trim('start'))}
							onMove={trim('start')}
						/>
						<Handle which='end' time={end} left={percent(end)} {...{ duration, fps }} onDrag={(e) => drag(e, trim('end'))} onMove={trim('end')} />
						<Playhead player={player} duration={duration} />
					</div>
				</div>
			</div>
		</div>
	);
}

interface HandleProps {
	which: 'start' | 'end';
	time: number;
	left: string;
	duration: number;
	fps: number;
	onDrag: (event: ReactPointerEvent<HTMLElement>) => void;
	onMove: (time: number) => void;
}

function Handle({ which, time, left, duration, fps, onDrag, onMove }: HandleProps) {
	const onKeyDown = (e: KeyboardEvent) => {
		const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
		if (!by) return;
		e.preventDefault();
		e.stopPropagation();
		onMove(Math.max(0, Math.min(duration, time + (by * (e.shiftKey ? 10 : 1)) / fps)));
	};
	return (
		<div
			role='slider'
			tabIndex={0}
			aria-label={which === 'start' ? 'Start of the clip' : 'End of the clip'}
			aria-valuemin={0}
			aria-valuemax={duration}
			aria-valuenow={time}
			aria-valuetext={formatTime(time)}
			className={cn(
				'absolute top-6 bottom-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center bg-primary outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-foreground',
				which === 'start' ? '-translate-x-full rounded-l-md' : 'rounded-r-md'
			)}
			style={{ left }}
			onPointerDown={onDrag}
			onKeyDown={onKeyDown}
		>
			<div className='h-6 w-0.5 rounded-full bg-primary-foreground/60' />
		</div>
	);
}

function Playhead({ player, duration }: { player: Player; duration: number }) {
	const { time } = useSyncExternalStore(player.subscribe, player.getState);
	return (
		<div
			className='pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-foreground'
			style={{ left: `${duration ? (Math.min(time, duration) / duration) * 100 : 0}%` }}
		>
			<div className='absolute -left-1.5 size-0 border-x-[6.5px] border-t-8 border-x-transparent border-t-foreground' />
		</div>
	);
}

function Wave({ clipId, index, duration, width, off }: { clipId: string; index: number; duration: number; width: number; off: boolean }) {
	const { data } = useQuery({ queryKey: ['waveform', clipId, index], queryFn: () => apiFetch<Waveform>(`clips/${clipId}/tracks/${index}/waveform`) });
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const c = canvas.current;
		const context = c?.getContext('2d');
		if (!c || !context || !data || !width || !duration) return;
		const peaks = Uint8Array.from(atob(data.peaks), (s) => s.charCodeAt(0));
		const scale = window.devicePixelRatio || 1;
		c.width = Math.round(width * scale);
		c.height = Math.round(c.clientHeight * scale);
		context.fillStyle = getComputedStyle(c).color;
		const middle = c.height / 2;
		for (let x = 0; x < c.width; x++) {
			const from = Math.floor((x / c.width) * duration * data.perSecond);
			const to = Math.max(from + 1, Math.floor(((x + 1) / c.width) * duration * data.perSecond));
			let peak = 0;
			for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i] ?? 0);
			// The square root brings out quiet sound, such as speech next to a game.
			const half = Math.max(scale / 2, Math.sqrt(peak / 255) * (middle - 2 * scale));
			context.fillRect(x, middle - half, 1, half * 2);
		}
	}, [data, width, duration, off]);
	return <canvas ref={canvas} className={cn('block h-full w-full', off ? 'text-muted-foreground/30' : 'text-primary/80')} />;
}
