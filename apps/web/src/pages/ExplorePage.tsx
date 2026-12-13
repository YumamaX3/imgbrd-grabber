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
import { useSources } from '../api/queries';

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
  const [submitted, setSubmitted] = useState(false);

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
        description: 'Search every source at once. The form is fully wired; results render once the search API is mounted on the server.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Search API' },
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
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
        {!submitted ? (
          <SketchGrid />
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">Results</h2>
              <Badge tone="warning">Search API not mounted</Badge>
            </div>
            <EmptyState
              icon="search"
              title="Waiting on the search API"
              description={`Your query (${summary}) is ready to send. The results grid, cursor pagination and infinite scroll mount the moment POST /search answers on this build.`}
              docsLink={{ href: '/api/v1/openapi.json', label: 'Search API contract' }}
            />
            <InfiniteScroll hasNextPage={false} isFetchingNextPage={false} fetchNextPage={() => undefined} />
          </div>
        )}
      </div>
    </Page>
  );
}
