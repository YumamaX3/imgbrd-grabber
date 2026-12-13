import type { ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '../lib/cn';

export interface PageHeaderProps {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  /** Link to the API docs section that backs this page. */
  apiDocs?: { href: string; label: string };
  className?: string;
}

export function PageHeader({ title, description, actions, apiDocs, className }: PageHeaderProps) {
  return (
    <div className={cn('mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between', className)}>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
        <p className="max-w-2xl text-sm text-fg-muted">{description}</p>
        {apiDocs ? (
          <a
            href={apiDocs.href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-fit items-center gap-1 text-xs font-medium text-accent underline-offset-4 hover:underline"
          >
            {apiDocs.label}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Standard page wrapper: header + body with consistent rhythm. */
export function Page({ header, children }: { header: PageHeaderProps; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <PageHeader {...header} />
      {children}
    </section>
  );
}
