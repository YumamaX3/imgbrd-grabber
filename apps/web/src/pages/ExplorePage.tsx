import { useMemo, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { Checkbox } from '../components/Checkbox';
import { Select } from '../components/Select';
import { SketchGrid } from '../components/SketchGrid';
import { InfiniteScroll } from '../components/InfiniteScroll';
import { EmptyState } from '../components/EmptyState';
import { Badge } from '../components/Badge';
import { useSearch, useSources } from '../api/queries';
import { ApiError } from '../api/client';
import type { SearchImage } from '../api/types';

const SORT_OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'newest', label: 'Newest' },
  { value: 'score', label: 'Score' },
  { value: 'random', label: 'Random' },
];

const RATING_OPTIONS = [
  { value: 'any', label: 'Any rating' },
  { value: 'safe', label: 'Safe' },
  { value: 'questionable', label: 'Questionable' },
  { value: 'explicit', label: 'Explicit' },
];

export function ExplorePage() {
  const sources = useSources();
  const [query, setQuery] = useState('');
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [rating, setRating] = useState('any');
  const [minWidth, setMinWidth] = useState('');
  const [minHeight, setMinHeight] = useState('');
  const [page, setPage] = useState(1);
  const [images, setImages] = useState<SearchImage[]>([]);
  const [searchErrors, setSearchErrors] = useState<Array<{ sourceId: string; message: string; code?: string }>>([]);
  const [pageCount, setPageCount] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const search = useSearch();

  const SORT_MAP: Record<string, 'source' | 'date' | 'score' | 'resolution' | 'random'> = {
    relevance: 'source',
    newest: 'date',
    score: 'score',
    random: 'random',
  };

  const effectiveQuery = (): string => {
    const base = query.trim();
    // Rating is real booru metatag syntax the source models receive; the
    // backend passes the query through verbatim, so this is not a fake field.
    if (rating === 'any') return base;
    return base ? `${base} rating:${rating}` : `rating:${rating}`;
  };

  const runSearch = async (nextPage: number, replace: boolean): Promise<void> => {
    const effective = effectiveQuery();
    if (!effective) return;
    try {
      const result = await search.mutateAsync({
        query: effective,
        ...(selectedSources.length > 0 ? { sources: selectedSources } : {}),
        page: nextPage,
        limit: 24,
        sort: SORT_MAP[sort] ?? 'source',
      });
      setPageCount(result.pageCount);
      setSearchErrors(result.errors);
      setImages((prev) => (replace ? result.images : [...prev, ...result.images]));
      setHasSearched(true);
    } catch (err) {
      setSearchErrors([
        {
          sourceId: 'search',
          message: err instanceof ApiError ? `${err.code}: ${err.message}` : 'Search request failed.',
        },
      ]);
      setHasSearched(true);
    }
  };

  const minW = Number.parseInt(minWidth, 10);
  const minH = Number.parseInt(minHeight, 10);
  const visibleImages = images.filter((img) => {
    if (Number.isFinite(minW) && minW > 0 && (img.width ?? 0) < minW) return false;
    if (Number.isFinite(minH) && minH > 0 && (img.height ?? 0) < minH) return false;
    return true;
  });
  const hasNextPage = pageCount > 0 && page < pageCount;
  const loadMore = (): void => {
    if (search.isPending || !hasNextPage) return;
    const next = page + 1;
    setPage(next);
    void runSearch(next, false);
  };

  const sourceList = sources.data ?? [];
  const allSelected = sourceList.length > 0 && selectedSources.length === sourceList.length;

  const summary = useMemo(() => {
    const parts: string[] = [];
    if (query) parts.push(`“${query}”`);
    parts.push(selectedSources.length ? `${selectedSources.length} source(s)` : 'all sources');
    if (sort !== 'relevance') parts.push(sort);
    if (rating !== 'any') parts.push(rating);
    return parts.join(' · ');
  }, [query, selectedSources, sort, rating]);

  const toggleSource = (id: string): void =>
    setSelectedSources((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  return (
    <Page
      header={{
        title: 'Explore',
        description: 'Search every source at once through the mounted multi-source engine. Results, per-source errors and pagination come from POST /search.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Search API' },
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          void runSearch(1, true);
        }}
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tags, md5, url:…, ~tag, -tag"
            aria-label="Search query"
            leadingIcon={<Search className="size-4" aria-hidden="true" />}
            className="flex-1"
          />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" leadingIcon={<Search className="size-4" aria-hidden="true" />}>
              Search
            </Button>
            <Button
              type="button"
              variant={advancedOpen ? 'secondary' : 'outline'}
              onClick={() => setAdvancedOpen((o) => !o)}
              leadingIcon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
              aria-expanded={advancedOpen}
              aria-controls="advanced-filters"
            >
              Filters
            </Button>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 flex items-center gap-2 text-sm font-medium text-fg">
            Sources
            {selectedSources.length > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedSources([])}
                className="inline-flex items-center gap-1 text-xs font-normal text-accent hover:underline"
              >
                clear <X className="size-3" aria-hidden="true" />
              </button>
            ) : null}
          </legend>
          {sources.isLoading ? (
            <span className="text-sm text-fg-subtle">Loading sources…</span>
          ) : sourceList.length === 0 ? (
            <span className="text-sm text-fg-subtle">No sources available yet.</span>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Checkbox
                label="All sources"
                checked={allSelected}
                indeterminate={selectedSources.length > 0 && !allSelected}
                onChange={() => setSelectedSources(allSelected ? [] : sourceList.map((s) => s.id))}
              />
              {sourceList.map((s) => (
                <Checkbox key={s.id} label={s.name} checked={selectedSources.includes(s.id)} onChange={() => toggleSource(s.id)} />
              ))}
            </div>
          )}
        </fieldset>

        {advancedOpen ? (
          <div id="advanced-filters" className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <Select label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} options={SORT_OPTIONS} />
            <Select label="Rating" value={rating} onChange={(e) => setRating(e.target.value)} options={RATING_OPTIONS} />
            <Input label="Min width" type="number" min={0} value={minWidth} onChange={(e) => setMinWidth(e.target.value)} placeholder="px" />
            <Input label="Min height" type="number" min={0} value={minHeight} onChange={(e) => setMinHeight(e.target.value)} placeholder="px" />
          </div>
        ) : null}

        <div className="flex items-center gap-2 text-xs text-fg-subtle">
          <Badge tone="neutral">{summary}</Badge>
        </div>
      </form>

      <div className="mt-6">
        {!hasSearched ? (
          <SketchGrid />
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">Results</h2>
              <Badge tone="neutral">
                {visibleImages.length} shown{pageCount > 0 ? ` · page ${page} of ${pageCount}` : ''}
              </Badge>
            </div>
            {searchErrors.length > 0 ? (
              <div className="flex flex-col gap-1 rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-fg">
                <span className="font-medium text-danger">Some sources failed:</span>
                {searchErrors.map((err, i) => (
                  <span key={i} className="text-fg-muted">
                    <span className="font-mono">{err.sourceId}</span>: {err.message}
                  </span>
                ))}
              </div>
            ) : null}
            {search.isPending && visibleImages.length === 0 ? (
              <p className="text-sm text-fg-subtle">Searching sources…</p>
            ) : visibleImages.length === 0 ? (
              <EmptyState
                icon="search"
                title="No results"
                description={`No images matched (${summary}).${searchErrors.length > 0 ? ' Every selected source errored — see the failures above.' : ''}`}
                docsLink={{ href: '/api/v1/openapi.json', label: 'Search API contract' }}
              />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {visibleImages.map((img) => {
                    const thumb = img.previewUrl ?? img.sampleUrl ?? img.fileUrl;
                    return (
                      <figure key={img.key} className="flex flex-col gap-1 overflow-hidden rounded-lg border border-border bg-surface">
                        {thumb ? (
                          <img src={thumb} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                        ) : (
                          <div className="flex aspect-square w-full items-center justify-center bg-surface-2 text-xs text-fg-subtle">no preview</div>
                        )}
                        <figcaption className="flex items-center justify-between gap-2 px-2 py-1.5">
                          <Badge tone="neutral">{img.sourceName ?? img.sourceId}</Badge>
                          {img.rating ? <span className="font-mono text-[10px] uppercase text-fg-subtle">{img.rating}</span> : null}
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
                <InfiniteScroll hasNextPage={hasNextPage} isFetchingNextPage={search.isPending} fetchNextPage={loadMore} />
              </>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
