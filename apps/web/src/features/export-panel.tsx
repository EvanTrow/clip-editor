import { useEffect, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CpuIcon, DownloadIcon, LinkIcon, TriangleAlertIcon, XIcon, ZapIcon } from 'lucide-react';
import {
	CODEC_NAMES,
	codecFor,
	codecProblem,
	CODECS,
	FORMAT_NAMES,
	FORMATS,
	hasVideoCodec,
	linkedRate,
	looksPoor,
	MAX_VIDEO_KBPS,
	MIN_VIDEO_KBPS,
	type Codec,
	type EncoderCheck,
	type ExportJob,
	type ExportRequest,
	type Format,
	type Settings,
	type SettingsPatch,
	type Size,
} from '@clip-editor/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NumberField } from '@/components/ui/number-field';
import { ProgressBar } from '@/components/ui/progress-bar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import { desktop } from '@/lib/desktop';
import { formatMB, formatNumber } from '@/lib/format';

export interface ExportPanelProps {
	clipId: string | null;
	/** What's still in the way of exporting; null when nothing is. */
	waiting: string | null;
	settings: Settings;
	onChange: (patch: SettingsPatch) => void;
	/** The picture's size after cropping. */
	output: Size | null;
	fps: number;
	bitDepth: number;
	seconds: number;
	hasAudio: boolean;
	request: Pick<ExportRequest, 'start' | 'end' | 'crop' | 'tracks'>;
	jobs: ExportJob[];
	onStarted: (job: ExportJob) => void;
}

function download(job: ExportJob) {
	if (desktop) return void desktop.saveExport(job.id, job.fileName);
	const link = document.createElement('a');
	link.href = `/api/exports/${job.id}/download`;
	link.download = job.fileName;
	link.click();
}

export function ExportPanel(props: ExportPanelProps) {
	const { clipId, waiting, settings, onChange, output, fps, bitDepth, seconds, hasAudio, request, jobs, onStarted } = props;
	const { format, codec, rate, webp } = settings;
	const video = hasVideoCodec(format);
	const linked = linkedRate(rate, seconds, hasAudio);

	const check = useQuery({
		queryKey: ['encoder', codec, output?.width, output?.height, bitDepth],
		queryFn: () => apiFetch<EncoderCheck>(`encoders/check?codec=${codec}&width=${output!.width}&height=${output!.height}&bitDepth=${bitDepth}`),
		enabled: video && output !== null,
		placeholderData: (old, query) => (query?.queryKey[1] === codec ? old : undefined),
	});

	// An export this page started is downloaded as soon as it's done.
	const started = useRef(new Set<string>());
	useEffect(() => {
		for (const job of jobs) if (job.state === 'done' && !job.downloaded && started.current.delete(job.id)) download(job);
	}, [jobs]);

	const start = useMutation({
		mutationFn: () =>
			apiFetch<ExportJob>(`clips/${clipId}/exports`, {
				method: 'POST',
				body: { ...request, format, codec, videoKbps: linked.videoKbps, rateMode: rate.mode, webp } satisfies ExportRequest,
			}),
		onSuccess: (job) => {
			started.current.add(job.id);
			onStarted(job);
		},
	});

	return (
		<>
			<section className='space-y-4 p-4'>
				<h2 className='text-sm font-semibold'>Export</h2>
				<div className='grid grid-cols-2 gap-3'>
					<div className='min-w-0 space-y-1.5'>
						<Label htmlFor='format' className='text-xs text-muted-foreground'>
							Format
						</Label>
						<Select value={format} onValueChange={(value) => onChange({ format: value as Format, codec: codecFor(value as Format, codec) })}>
							<SelectTrigger id='format' className='w-full'>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{FORMATS.map((f) => (
									<SelectItem key={f} value={f}>
										{FORMAT_NAMES[f]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					{video && (
						<div className='min-w-0 space-y-1.5'>
							<Label htmlFor='codec' className='text-xs text-muted-foreground'>
								Codec
							</Label>
							<Select value={codec} onValueChange={(value) => onChange({ codec: value as Codec })}>
								<SelectTrigger id='codec' className='w-full'>
									<SelectValue>{CODEC_NAMES[codec]}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{CODECS.map((c) => {
										const problem = codecProblem(format, c);
										return (
											<SelectItem key={c} value={c} disabled={problem !== null}>
												{CODEC_NAMES[c]}
												{problem && <span className='text-xs text-muted-foreground'>{problem}</span>}
											</SelectItem>
										);
									})}
								</SelectContent>
							</Select>
						</div>
					)}
				</div>

				{video ? (
					<>
						<div className='grid grid-cols-[1fr_auto_1fr] items-end gap-2'>
							<NumberField
								label='Video bitrate'
								unit='Mbps'
								value={formatNumber(linked.videoKbps / 1000)}
								min={MIN_VIDEO_KBPS / 1000}
								max={MAX_VIDEO_KBPS / 1000}
								onChange={(mbps) => onChange({ rate: { ...rate, mode: 'bitrate', videoKbps: Math.round(mbps * 1000) } })}
							/>
							<LinkIcon className='mb-2.5 size-4 text-muted-foreground' aria-label='linked with' />
							<NumberField
								label='Estimated size'
								unit='MB'
								value={formatNumber(linked.sizeMB, linked.sizeMB < 10 ? 2 : 1)}
								min={0.01}
								max={1_000_000}
								onChange={(targetMB) => onChange({ rate: { ...rate, mode: 'size', targetMB } })}
							/>
						</div>
						<p className='text-xs text-muted-foreground'>
							{rate.mode === 'size' ? 'The size stays the same when you trim.' : 'The bitrate stays the same when you trim.'}
						</p>
						{linked.tooSmall ? (
							<Warning>Too small for this length. Trim the clip or allow a larger file.</Warning>
						) : (
							output && looksPoor(linked.videoKbps, output.width, output.height, fps) && <Warning>This will look blocky at this size.</Warning>
						)}
						{check.data && (
							<div className='flex gap-2 text-xs text-muted-foreground'>
								{check.data.hardware ? <ZapIcon className='size-4 shrink-0 text-success' /> : <CpuIcon className='size-4 shrink-0' />}
								<div>
									<p className='text-foreground'>{check.data.label}</p>
									{check.data.note && <p>{check.data.note}</p>}
								</div>
							</div>
						)}
					</>
				) : (
					<>
						<div className='grid grid-cols-3 gap-2'>
							<NumberField
								label='Quality'
								value={String(webp.quality)}
								min={1}
								max={100}
								onChange={(n) => onChange({ webp: { ...webp, quality: Math.round(n) } })}
							/>
							<NumberField
								label='Frames/s'
								value={String(webp.fps)}
								min={1}
								max={60}
								onChange={(n) => onChange({ webp: { ...webp, fps: Math.round(n) } })}
							/>
							<NumberField
								label='Width'
								value={String(webp.width)}
								min={16}
								max={4096}
								onChange={(n) => onChange({ webp: { ...webp, width: Math.round(n) } })}
							/>
						</div>
						<p className='text-xs text-muted-foreground'>A silent, looping picture. Its size is only known once it’s made.</p>
						{seconds > 15 && <Warning>Animated WebP gets large and slow for clips this long.</Warning>}
					</>
				)}

				<Button className='w-full' disabled={!clipId || waiting !== null || start.isPending} onClick={() => start.mutate()}>
					{waiting ?? 'Export'}
				</Button>
			</section>
			{jobs.length > 0 && (
				<section className='space-y-3 border-t p-4' aria-label='Exports'>
					{[...jobs].reverse().map((job) => (
						<Job key={job.id} job={job} />
					))}
				</section>
			)}
		</>
	);
}

function Warning({ children }: { children: string }) {
	return (
		<p className='flex gap-2 text-xs text-warning'>
			<TriangleAlertIcon className='size-4 shrink-0' />
			{children}
		</p>
	);
}

function Job({ job }: { job: ExportJob }) {
	const active = job.state === 'queued' || job.state === 'running';
	const cancel = useMutation({ mutationFn: () => apiFetch(`exports/${job.id}`, { method: 'DELETE' }) });
	const status = {
		queued: 'Waiting',
		running: [job.percent === null ? 'Working' : `${Math.floor(job.percent)}%`, job.fps && `${Math.round(job.fps)} fps`].filter(Boolean).join(', '),
		done: `${formatMB(job.size / 1e6)}${job.downloaded ? (desktop ? ', saved' : ', downloaded') : ''}`,
		error: 'Failed',
		cancelled: 'Cancelled',
	}[job.state];
	return (
		<div className='space-y-2 rounded-md border bg-card p-3 text-xs'>
			<div className='flex items-start gap-2'>
				<div className='min-w-0 flex-1'>
					<p className='truncate text-sm' title={job.fileName}>
						{job.fileName}
					</p>
					<p className='text-muted-foreground tabular-nums'>{status}</p>
				</div>
				{active && (
					<Button variant='ghost' size='icon-sm' aria-label='Cancel this export' onClick={() => cancel.mutate()}>
						<XIcon />
					</Button>
				)}
				{job.state === 'done' && !job.downloaded && (
					<Button variant='outline' size='sm' onClick={() => download(job)}>
						<DownloadIcon /> {desktop ? 'Save' : 'Download'}
					</Button>
				)}
			</div>
			{active && <ProgressBar value={job.state === 'queued' ? 0 : (job.percent ?? undefined)} label={`Exporting ${job.fileName}`} />}
			{job.note && <p className='text-muted-foreground'>{job.note}</p>}
			{job.error && <p className='break-words text-destructive'>{job.error}</p>}
		</div>
	);
}
