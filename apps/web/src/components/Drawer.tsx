import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Button } from './Button';
import { useOverlay } from './Modal';

export type DrawerSide = 'left' | 'right' | 'bottom';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  side?: DrawerSide;
  className?: string;
}

const SIDE: Record<DrawerSide, string> = {
  right: 'inset-y-0 right-0 h-full w-full max-w-md border-l animate-[drawer-in-right_200ms_cubic-bezier(0.16,1,0.3,1)]',
  left: 'inset-y-0 left-0 h-full w-full max-w-md border-r animate-[drawer-in-left_200ms_cubic-bezier(0.16,1,0.3,1)]',
  bottom: 'inset-x-0 bottom-0 max-h-[85dvh] w-full border-t animate-[drawer-in-bottom_200ms_cubic-bezier(0.16,1,0.3,1)]',
};

export function Drawer({ open, onClose, title, description, children, footer, side = 'right', className }: DrawerProps) {
  const { containerRef, titleId } = useOverlay(open, onClose);
  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50">
      <style>{`
        @keyframes drawer-in-right { from { transform: translateX(100%); } to { transform: translateX(0); } }
        @keyframes drawer-in-left { from { transform: translateX(-100%); } to { transform: translateX(0); } }
        @keyframes drawer-in-bottom { from { transform: translateY(100%); } to { transform: translateY(0); } }
      `}</style>
      <div className="absolute inset-0 animate-fade-in bg-[var(--app-overlay)]" onClick={onClose} aria-hidden="true" />
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'absolute flex flex-col border-border bg-surface shadow-[var(--app-shadow)] outline-none',
          SIDE[side],
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="flex flex-col gap-1">
            <h2 id={titleId} className="text-lg font-semibold text-fg">
              {title}
            </h2>
            {description ? <p className="text-sm text-fg-muted">{description}</p> : null}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel" className="-mr-1 -mt-1">
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
