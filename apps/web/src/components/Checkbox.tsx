import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { useId } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../lib/cn';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: ReactNode;
  description?: ReactNode;
  indeterminate?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({
  label,
  description,
  indeterminate = false,
  className,
  id,
  checked,
  ...rest
}: CheckboxProps) {
  const autoId = useId();
  const boxId = id ?? autoId;

  return (
    <label
      htmlFor={boxId}
      className={cn('group inline-flex cursor-pointer items-start gap-2.5 select-none', className)}
    >
      <span className="relative mt-0.5 inline-flex size-4 shrink-0 items-center justify-center">
        <input
          id={boxId}
          type="checkbox"
          checked={checked}
          aria-checked={indeterminate ? 'mixed' : checked}
          ref={(el) => {
            if (el) el.indeterminate = indeterminate;
          }}
          className={cn(
            'peer size-4 cursor-pointer appearance-none rounded border border-border-strong bg-surface',
            'transition-colors checked:border-accent checked:bg-accent',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
            'disabled:cursor-not-allowed disabled:opacity-50',
          )}
          {...rest}
        />
        <Check
          className="pointer-events-none absolute size-3 text-accent-fg opacity-0 peer-checked:opacity-100"
          aria-hidden="true"
          strokeWidth={3}
        />
        {indeterminate ? (
          <span className="pointer-events-none absolute h-0.5 w-2 rounded bg-accent-fg" aria-hidden="true" />
        ) : null}
      </span>
      {label || description ? (
        <span className="flex flex-col gap-0.5">
          {label ? <span className="text-sm text-fg">{label}</span> : null}
          {description ? <span className="text-xs text-fg-subtle">{description}</span> : null}
        </span>
      ) : null}
    </label>
  );
}
