import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LoaderCircleIcon, PauseIcon, PlayIcon, Volume2Icon, VolumeXIcon } from 'lucide-react';
import { cropPixels, fitRect, type Clip, type ExportJob, type Rect, type Settings, type SettingsPatch } from '@clip-editor/shared';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/progress-bar';
import { formatTime } from '@/lib/format';
import { CropOverlay } from './crop-overlay';
import { CropPanel } from './crop-panel';
import { ExportPanel } from './export-panel';
import { Player } from './player';
import { Timeline } from './timeline';
import type { OpenClip } from './use-clip';
import { useSize } from './use-size';

export interface EditorProps {
	open: OpenClip;
	clip: Clip | null;
	jobs: ExportJob[];
	addJob: (job: ExportJob) => void;
	settings: Settings;
	update: (patch: SettingsPatch) => void;
}

/** The shortest a clip can be trimmed to, in seconds. */
const SHORTEST = 0.1;
const isTyping = (target: EventTarget | null) =>
	target instanceof HTMLElement && target.closest('input:not([type=range]), [role=listbox], [role=combobox]') !== null;

export function Editor({ open, clip, jobs, addJob, settings, update }: EditorProps) {
	const [player] = useState(() => new Player());
	useEffect(() => () => player.dispose(), [player]);
	const { playing, media, failed } = usePlayerParts(player);
	const [stage, room] = useSize();

	// The server's word is final, but the file itself says enough to start with.
	const video = clip?.video ?? null;
	const width = video?.width ?? media?.width;
	const height = video?.height ?? media?.height;
	const source = useMemo(() => (width && height ? { width, height } : null), [width, height]);
	const duration = clip?.duration || media?.duration || 0;
	const fps = video?.fps ?? 60;

	// An `end` of null is the recording's own end, which isn't known at first.
	const [trim, setTrim] = useState<{ start: number; end: number | null }>({ start: 0, end: null });
	const { start } = trim;
	const end = trim.end ?? duration;
	const changeTrim = (from: number, to: number) => {
		const frame = (time: number) => Math.round(time * fps) / fps;
		const startMoved = from !== start;
		const newStart = startMoved ? Math.max(0, Math.min(frame(from), end - SHORTEST)) : start;
		const newEnd = startMoved ? end : Math.min(duration, Math.max(frame(to), start + SHORTEST));
		setTrim({ start: newStart, end: newEnd >= duration - 0.5 / fps ? null : newEnd });
	};
	useEffect(() => player.setRange(start, end || Infinity), [player, start, end]);

	const { crop, volume } = settings;
	const tracks = useMemo(() => clip?.tracks ?? [], [clip]);
	// A mix of other tracks is off, or their sound would double. Turning it on is for this clip only, so the next one is judged on its own.
	const [keptMixes, setKeptMixes] = useState<number[]>([]);
	const off = useMemo(() => {
		const mixes = tracks.filter((t) => t.mixOf && !keptMixes.includes(t.index)).map((t) => t.index);
		return [...new Set([...settings.mutedTracks, ...mixes])];
	}, [tracks, keptMixes, settings.mutedTracks]);
	const mute = (index: number, muted: boolean) => {
		const saved = settings.mutedTracks.filter((i) => i !== index);
		if (tracks.find((t) => t.index === index)?.mixOf) {
			setKeptMixes((old) => (muted ? old.filter((i) => i !== index) : [...old, index]));
			if (!muted && saved.length < settings.mutedTracks.length) update({ mutedTracks: saved });
		} else update({ mutedTracks: muted ? [...saved, index].sort((a, b) => a - b) : saved });
	};
	const rect = useMemo<Rect>(() => (source ? fitRect(crop.aspect, crop.rect, source) : crop.rect), [crop, source]);
	const output = useMemo(
		() =>
			source
				? crop.enabled
					? cropPixels(rect, source)
					: { width: source.width - (source.width % 2), height: source.height - (source.height % 2) }
				: null,
		[crop.enabled, rect, source]
	);

	const previewReady = clip?.preview.state === 'ready';
	const url = previewReady ? `/api/clips/${clip.id}/preview` : open.localUrl;
	useEffect(() => player.setSource(url), [player, url]);
	const ready =
		clip?.tracks
			.filter((t) => t.ready)
			.map((t) => t.index)
			.join(',') ?? '';
	const clipId = clip?.id;
	useEffect(() => {
		player.setTracks(new Map(ready ? ready.split(',').map((i) => [Number(i), `/api/clips/${clipId}/tracks/${i}/audio`]) : []));
	}, [player, clipId, ready]);
	useEffect(() => player.setMuted(off), [player, off]);
	useEffect(() => player.setVolume(volume), [player, volume]);

	const setPoint = (which: 'start' | 'end') => {
		const { time } = player.getState();
		if (which === 'start') changeTrim(Math.min(time, end - SHORTEST), end);
		else changeTrim(start, Math.max(time, start + SHORTEST));
	};
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
			const actions: Record<string, () => void> = {
				' ': player.toggle,
				i: () => setPoint('start'),
				o: () => setPoint('end'),
				ArrowLeft: () => player.step(e.shiftKey ? -10 : -1, fps),
				ArrowRight: () => player.step(e.shiftKey ? 10 : 1, fps),
				Home: () => player.seek(start),
				End: () => player.seek(Math.max(start, end - 0.5 / fps)),
			};
			const action = actions[e.key] ?? actions[e.key.toLowerCase()];
			// Space on a button presses that button.
			if (!action || (e.key === ' ' && e.target instanceof HTMLElement && e.target.closest('button, [role=checkbox], [role=switch]'))) return;
			e.preventDefault();
			action();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	});

	const picture = source ?? { width: 16, height: 9 };
	const scale = Math.min(room.width / picture.width, room.height / picture.height) || 0;
	const chosen = tracks.map((t) => t.index).filter((i) => !off.includes(i));
	const uploading = open.localUrl !== null && open.uploaded < open.size;
	const waiting = clip?.error
		? 'This clip can’t be exported'
		: uploading
			? `Uploading ${Math.floor((open.uploaded / open.size) * 100)}%`
			: clip?.state !== 'ready'
				? 'Reading the clip'
				: !clip.tracksCompared
					? 'Comparing the audio tracks'
					: null;

	return (
		<div className='flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row'>
			<main className='flex min-w-0 flex-col lg:min-h-0 lg:flex-1'>
				<div className='relative h-[40vh] shrink-0 bg-black/60 p-3 lg:h-auto lg:min-h-60 lg:flex-1 lg:shrink'>
					<div ref={stage} className='flex size-full items-center justify-center overflow-hidden'>
						<div data-picture className='relative shrink-0' style={{ width: picture.width * scale, height: picture.height * scale }}>
							<Screen player={player} />
							{crop.enabled && source && (
								<CropOverlay rect={rect} aspect={crop.aspect} source={source} onChange={(r) => update({ crop: { ...crop, rect: r } })} />
							)}
							{(failed || !url || clip?.error) && <Unplayable clip={clip} />}
						</div>
					</div>
				</div>
				{(uploading || clip?.preview.state === 'working') && !clip?.error && (
					<div className='flex items-center gap-3 border-t px-4 py-2 text-xs text-muted-foreground'>
						<span className='shrink-0 tabular-nums'>
							{uploading ? `Uploading ${Math.floor((open.uploaded / open.size) * 100)}%` : `Making a smoother preview ${clip?.preview.percent}%`}
						</span>
						<ProgressBar
							className='h-1'
							value={uploading ? (open.uploaded / open.size) * 100 : clip?.preview.percent}
							label={uploading ? 'Uploading the clip' : 'Making a smoother preview'}
						/>
					</div>
				)}
				<div className='flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2 text-sm'>
					<Button size='icon' onClick={player.toggle} disabled={!duration} aria-label={playing ? 'Pause' : 'Play'}>
						{playing ? <PauseIcon /> : <PlayIcon />}
					</Button>
					<Clock player={player} duration={duration} />
					<div className='flex items-center gap-2'>
						<Button variant='outline' size='sm' onClick={() => setPoint('start')} disabled={!duration}>
							Set start <Key>I</Key>
						</Button>
						<Button variant='outline' size='sm' onClick={() => setPoint('end')} disabled={!duration}>
							Set end <Key>O</Key>
						</Button>
						{(start > 0 || trim.end !== null) && (
							<Button variant='ghost' size='sm' onClick={() => setTrim({ start: 0, end: null })}>
								Reset
							</Button>
						)}
					</div>
					<p className='text-muted-foreground tabular-nums'>
						{formatTime(start)} to {formatTime(end)}, <span className='text-foreground'>{formatTime(end - start)}</span> long
					</p>
					<div className='ml-auto flex items-center gap-2'>
						<Button
							variant='ghost'
							size='icon-sm'
							aria-label={volume ? 'Mute the preview' : 'Unmute the preview'}
							onClick={() => update({ volume: volume ? 0 : 1 })}
						>
							{volume ? <Volume2Icon /> : <VolumeXIcon />}
						</Button>
						<input
							type='range'
							min={0}
							max={1}
							step={0.01}
							value={volume}
							onChange={(e) => update({ volume: Number(e.target.value) })}
							className='w-28 accent-primary'
							aria-label='Preview volume'
							title='Only the preview’s volume. The export isn’t changed.'
						/>
					</div>
				</div>
				<div className='shrink-0 border-t pb-3 lg:max-h-[45vh] lg:overflow-y-auto'>
					<Timeline
						clipId={clip?.id ?? null}
						noTracks={clip?.state === 'ready' ? 'No sound' : clip?.error ? '' : uploading ? 'Sound after upload' : 'Reading sound'}
						muted={off}
						onMute={mute}
						onTrim={changeTrim}
						{...{ player, duration, fps, tracks, start, end }}
					/>
				</div>
			</main>
			<aside className='shrink-0 overflow-y-auto border-t bg-sidebar lg:w-88 lg:border-t-0 lg:border-l'>
				<CropPanel crop={crop} rect={rect} source={source} onChange={(next) => update({ crop: next })} />
				<ExportPanel
					clipId={clip?.id ?? null}
					onChange={update}
					bitDepth={video?.bitDepth ?? 8}
					seconds={end - start}
					hasAudio={clip?.state === 'ready' ? chosen.length > 0 : true}
					request={{ start, end, crop: crop.enabled ? rect : null, tracks: chosen }}
					onStarted={addJob}
					{...{ waiting, settings, output, fps, jobs }}
				/>
			</aside>
		</div>
	);
}

/** Everything but the time, which changes sixty times a second. */
function usePlayerParts(player: Player) {
	const playing = useSyncExternalStore(player.subscribe, () => player.getState().playing);
	const media = useSyncExternalStore(player.subscribe, () => player.getState().media);
	const failed = useSyncExternalStore(player.subscribe, () => player.getState().failed);
	return { playing, media, failed };
}

function Screen({ player }: { player: Player }) {
	const video = useRef<HTMLVideoElement>(null);
	useEffect(() => player.attach(video.current!), [player]);
	return <video ref={video} className='size-full bg-black' playsInline preload='auto' onClick={player.toggle} />;
}

function Clock({ player, duration }: { player: Player; duration: number }) {
	const { time } = useSyncExternalStore(player.subscribe, player.getState);
	return (
		<p className='tabular-nums'>
			{formatTime(time)} <span className='text-muted-foreground'>/ {formatTime(duration)}</span>
		</p>
	);
}

const Key = ({ children }: { children: string }) => <kbd className='rounded border px-1 font-sans text-[10px] text-muted-foreground'>{children}</kbd>;

function Unplayable({ clip }: { clip: Clip | null }) {
	const message = clip?.error ?? (clip?.preview.state === 'error' ? 'No preview could be made, but the clip can still be exported.' : null);
	return (
		<div className='absolute inset-0 flex items-center justify-center gap-2 bg-black/70 p-4 text-center text-sm'>
			{message ?? (
				<>
					<LoaderCircleIcon className='size-4 animate-spin' /> Preparing a preview
				</>
			)}
		</div>
	);
}
