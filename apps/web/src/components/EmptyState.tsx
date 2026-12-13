import type { ReactNode } from 'react';
import { FileQuestion, Inbox } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '../lib/cn';

export interface EmptyStateProps {
  title: string;
  description: ReactNode;
  icon?: 'inbox' | 'search';
  action?: ReactNode;
  docsLink?: { href: string; label: string };
  className?: string;
  compact?: boolean;
}

/** Honest empty state: says what will live here and where the API contract is. */
export function EmptyState({ title, description, icon = 'inbox', action, docsLink, className, compact = false }: EmptyStateProps) {
  const Icon = icon === 'search' ? FileQuestion : Inbox;
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-surface/50 text-center',
        compact ? 'px-4 py-8' : 'px-6 py-16',
        className,
      )}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-fg-subtle">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      <div className="flex max-w-md flex-col gap-1">
        <h3 className="text-base font-semibold text-fg">{title}</h3>
        <div className="text-sm text-fg-muted">{description}</div>
      </div>
      {docsLink ? (
        <Link
          to={docsLink.href}
          className="text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:underline"
        >
          {docsLink.label}
        </Link>
      ) : null}
      {action}
    </div>
  );
}
