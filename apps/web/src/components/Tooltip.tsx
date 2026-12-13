import type { ReactNode } from 'react';
import { cloneElement, useId, useState } from 'react';
import type { ReactElement } from 'react';
import { cn } from '../lib/cn';

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement;
  side?: 'top' | 'bottom';
  className?: string;
}

/**
 * Accessible tooltip: shown on hover AND keyboard focus, wired with
 * aria-describedby, hidden from the accessibility tree when closed.
 * The trigger must be focusable (a button, link or input).
 */
export function Tooltip({ content, children, side = 'top', className }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);

  const trigger = cloneElement(
    children as ReactElement<{ 'aria-describedby'?: string; onFocus?: () => void; onBlur?: () => void }>,
    {
      'aria-describedby': open ? id : undefined,
      onFocus: () => setOpen(true),
      onBlur: () => setOpen(false),
    },
  );

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {trigger}
      <span
        role="tooltip"
        id={id}
        hidden={!open}
        className={cn(
          'absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-surface-3 px-2 py-1 text-xs text-fg shadow-[var(--app-shadow)]',
          side === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
          className,
        )}
      >
        {content}
      </span>
    </span>
  );
}
