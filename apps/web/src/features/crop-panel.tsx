import { ASPECTS, cropPixels, refitRect, type Aspect, type Rect, type Settings, type Size } from '@clip-editor/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

const NAMES: Record<Aspect, string> = {
	'16:9': '16:9 widescreen',
	'21:9': '21:9 ultrawide',
	'4:3': '4:3',
	'1:1': '1:1 square',
	'9:16': '9:16 vertical',
	free: 'Free',
};

export interface CropPanelProps {
	crop: Settings['crop'];
	/** The crop as it applies to this clip. */
	rect: Rect;
	source: Size | null;
	onChange: (crop: Settings['crop']) => void;
}

export function CropPanel({ crop, rect, source, onChange }: CropPanelProps) {
	const pixels = source && cropPixels(rect, source);
	return (
		<section className='space-y-3 border-b p-4'>
			<div className='flex items-center justify-between'>
				<Label htmlFor='crop' className='text-sm font-semibold'>
					Crop
				</Label>
				<Switch id='crop' checked={crop.enabled} onCheckedChange={(enabled) => onChange({ ...crop, enabled })} />
			</div>
			{crop.enabled && (
				<>
					<Select
						value={crop.aspect}
						onValueChange={(value) => {
							const aspect = value as Aspect;
							onChange({ ...crop, aspect, rect: source ? refitRect(aspect, rect, source) : rect });
						}}
					>
						<SelectTrigger className='w-full' aria-label='Shape'>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{ASPECTS.map((a) => (
								<SelectItem key={a} value={a}>
									{NAMES[a]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<div className='flex items-center justify-between text-xs text-muted-foreground'>
						<span className='tabular-nums'>{pixels && `${pixels.width} × ${pixels.height}`}</span>
						<Button
							variant='ghost'
							size='sm'
							disabled={!source}
							onClick={() => source && onChange({ ...crop, rect: refitRect(crop.aspect, { x: 0, y: 0, width: 1, height: 1 }, source) })}
						>
							Center and fill
						</Button>
					</div>
				</>
			)}
		</section>
	);
}
