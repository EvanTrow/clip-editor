import { useId, useState } from 'react';
import { Input } from './input';
import { Label } from './label';
import { cn } from '@/lib/utils';

export interface NumberFieldProps {
	label: string;
	unit?: string;
	value: string;
	min: number;
	max: number;
	/** Only called with numbers within the limits. */
	onChange: (value: number) => void;
	className?: string;
}

/** A field for a number. While it's being typed in it keeps exactly what was typed, whatever the value turns into. */
export function NumberField({ label, unit, value, min, max, onChange, className }: NumberFieldProps) {
	const id = useId();
	const [draft, setDraft] = useState<string | null>(null);
	const parse = (text: string) => {
		const n = Number(text.trim().replace(',', '.'));
		return text.trim() !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
	};
	return (
		<div className={cn('min-w-0 space-y-1.5', className)}>
			<Label htmlFor={id} className='text-xs text-muted-foreground'>
				{label}
			</Label>
			<div className='relative'>
				<Input
					id={id}
					inputMode='decimal'
					autoComplete='off'
					value={draft ?? value}
					aria-invalid={draft !== null && parse(draft) === null}
					className={cn('tabular-nums', unit && 'pr-13')}
					onFocus={(e) => {
						setDraft(value);
						e.target.select();
					}}
					onBlur={() => setDraft(null)}
					onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
					onChange={(e) => {
						setDraft(e.target.value);
						const n = parse(e.target.value);
						if (n !== null) onChange(n);
					}}
				/>
				{unit && <span className='pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground'>{unit}</span>}
			</div>
		</div>
	);
}
