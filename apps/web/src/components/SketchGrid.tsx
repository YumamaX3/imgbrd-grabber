import { Skeleton } from './Skeleton';

/** Idle-state placeholder for the Explore results grid. */
export function SketchGrid() {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg">Results</h2>
        <span className="text-xs text-fg-subtle">Run a search to fill this grid</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 opacity-60">
            <Skeleton className="aspect-4/5 rounded-lg" />
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}
