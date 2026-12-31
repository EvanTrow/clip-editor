import { cn } from '@/lib/utils';

export interface ProgressBarProps {
	/** 0–100. Leave undefined for an indeterminate bar. */
	value?: number;
	label: string;
	tone?: 'primary' | 'success' | 'warning' | 'destructive';
	className?: string;
}

const toneClass = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-warning', destructive: 'bg-destructive' } as const;

export function ProgressBar({ value, label, tone = 'primary', className }: ProgressBarProps) {
	const clamped = value === undefined ? undefined : Math.min(100, Math.max(0, value));
	return (
		<div
			role='progressbar'
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={clamped === undefined ? undefined : Math.round(clamped)}
			className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', className)}
		>
			<div
				className={cn(
					'h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none',
					toneClass[tone],
					clamped === undefined && 'w-1/3 animate-pulse'
				)}
				style={clamped === undefined ? undefined : { width: `${clamped}%` }}
			/>
		</div>
	);
}
