import { cn } from '../lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton h-4 w-full', className)} aria-hidden="true" />;
}

/** Card-shaped placeholder for page bodies awaiting data. */
export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5" aria-hidden="true">
      <div className="skeleton h-5 w-1/3" />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className={cn('skeleton h-3', i % 2 === 0 ? 'w-full' : 'w-4/5')} />
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border" aria-hidden="true">
      <div className="flex gap-4 border-b border-border bg-surface-2 px-4 py-3">
        {Array.from({ length: cols }, (_, i) => (
          <div key={i} className="skeleton h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-4 border-b border-border/70 px-4 py-3">
          {Array.from({ length: cols }, (_, c) => (
            <div key={c} className="skeleton h-3 flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonGrid({ items = 8 }: { items?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: items }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <div className="skeleton aspect-4/5 w-full rounded-lg" />
          <div className="skeleton h-3 w-3/4" />
        </div>
      ))}
    </div>
  );
}
