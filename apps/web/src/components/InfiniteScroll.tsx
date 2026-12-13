import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

export interface InfiniteScrollProps {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  children?: React.ReactNode;
}

/**
 * Sentinel that calls fetchNextPage when scrolled into view.
 * Ready for the search API's cursor pagination; renders nothing extra when done.
 */
export function InfiniteScroll({ hasNextPage, isFetchingNextPage, fetchNextPage }: InfiniteScrollProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [supported] = useState(() => typeof IntersectionObserver !== 'undefined');

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasNextPage || !supported) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) fetchNextPage();
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, supported]);

  if (!hasNextPage) return null;

  return (
    <div ref={sentinelRef} className="flex items-center justify-center py-6 text-sm text-fg-subtle" aria-live="polite">
      {isFetchingNextPage ? (
        <span className="inline-flex items-center gap-2">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> Loading more…
        </span>
      ) : supported ? (
        'Scroll for more'
      ) : (
        <button type="button" onClick={fetchNextPage} className="text-accent underline-offset-4 hover:underline">
          Load more
        </button>
      )}
    </div>
  );
}
