import type { PointerEvent as ReactPointerEvent } from 'react';
import { fitRect, resizeRect, type Aspect, type Rect, type Size } from '@clip-editor/shared';
import { cn } from '@/lib/utils';

const CORNERS = [
	{ x: -1, y: -1, className: '-top-px -left-px cursor-nwse-resize border-t-4 border-l-4', name: 'Top left' },
	{ x: 1, y: -1, className: '-top-px -right-px cursor-nesw-resize border-t-4 border-r-4', name: 'Top right' },
	{ x: -1, y: 1, className: '-bottom-px -left-px cursor-nesw-resize border-b-4 border-l-4', name: 'Bottom left' },
	{ x: 1, y: 1, className: '-right-px -bottom-px cursor-nwse-resize border-r-4 border-b-4', name: 'Bottom right' },
] as const;

export interface CropOverlayProps {
	rect: Rect;
	aspect: Aspect;
	source: Size;
	onChange: (rect: Rect) => void;
}

/** The crop, drawn over the picture. It can be dragged around, and resized by its corners. */
export function CropOverlay({ rect, aspect, source, onChange }: CropOverlayProps) {
	/** Follows the pointer until it's let go. `move` gets how far it went, and where it is, in fractions of the picture. */
	const drag = (event: ReactPointerEvent<HTMLElement>, move: (by: { x: number; y: number }, at: { x: number; y: number }) => Rect) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const target = event.currentTarget;
		const picture = target.closest('[data-picture]')!.getBoundingClientRect();
		const from = { x: event.clientX, y: event.clientY };
		target.setPointerCapture(event.pointerId);
		const follow = (e: PointerEvent) =>
			onChange(
				move(
					{ x: (e.clientX - from.x) / picture.width, y: (e.clientY - from.y) / picture.height },
					{ x: (e.clientX - picture.left) / picture.width, y: (e.clientY - picture.top) / picture.height }
				)
			);
		const stop = () => {
			target.removeEventListener('pointermove', follow);
			target.removeEventListener('pointerup', stop);
			target.removeEventListener('pointercancel', stop);
		};
		target.addEventListener('pointermove', follow);
		target.addEventListener('pointerup', stop);
		target.addEventListener('pointercancel', stop);
	};
	const percent = (n: number) => `${n * 100}%`;
	const nudge = (x: number, y: number) => onChange(fitRect(aspect, { ...rect, x: rect.x + x, y: rect.y + y }, source));

	return (
		<div className='absolute inset-0 overflow-hidden'>
			<div
				role='group'
				tabIndex={0}
				aria-label='Crop. Drag it, or use Shift and the arrow keys to move it.'
				className='absolute cursor-move touch-none shadow-[0_0_0_9999px_rgb(0_0_0/0.65)] ring-1 ring-primary outline-none focus-visible:ring-2'
				style={{ left: percent(rect.x), top: percent(rect.y), width: percent(rect.width), height: percent(rect.height) }}
				onPointerDown={(e) => drag(e, (by) => fitRect(aspect, { ...rect, x: rect.x + by.x, y: rect.y + by.y }, source))}
				onKeyDown={(e) => {
					const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
					if (!e.shiftKey || !by) return;
					e.preventDefault();
					e.stopPropagation();
					nudge(by[0]! * 0.005, by[1]! * 0.005);
				}}
			>
				<div className='pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-30'>
					{Array.from({ length: 9 }, (_, i) => (
						<div key={i} className={cn('border-white', i % 3 < 2 && 'border-r', i < 6 && 'border-b')} />
					))}
				</div>
				{CORNERS.map((corner) => (
					<div
						key={corner.name}
						title={`${corner.name} corner`}
						className={cn('absolute size-5 touch-none border-primary', corner.className)}
						onPointerDown={(e) => drag(e, (_, at) => resizeRect(aspect, rect, corner, at, source))}
					/>
				))}
			</div>
		</div>
	);
}
