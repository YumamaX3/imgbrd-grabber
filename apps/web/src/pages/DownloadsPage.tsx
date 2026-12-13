import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Pause, Play, RotateCcw, Trash } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Checkbox } from '../components/Checkbox';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { api, ApiError } from '../api/client';
import type { JobView } from '../api/types';

const STATE_TONE = {
  pending: 'neutral',
  queued: 'info',
  resolving: 'info',
  downloading: 'accent',
  verifying: 'accent',
  processing: 'accent',
  completed: 'success',
  failed: 'danger',
  retrying: 'warning',
  paused: 'warning',
  cancelled: 'neutral',
  skipped: 'neutral',
  duplicate: 'neutral',
} as const;

type JobState = keyof typeof STATE_TONE;

interface JobsResponse {
  items: JobView[];
  total?: number;
}

export function DownloadsPage() {
  const toast = useToast();
  const [selected, setSelected] = useState<Set<number>>(new Set());

  // The jobs route is not mounted on this build yet: a 404 is expected and
  // rendered honestly instead of being treated as a generic failure.
  const jobs = useQuery({
    queryKey: ['downloads'],
    queryFn: () => api.get<JobsResponse>('/jobs', { query: { limit: 50 } }),
    retry: false,
  });

  const notMounted = jobs.error instanceof ApiError && jobs.error.isNotMounted;
  const rows = jobs.data?.items ?? [];

  const bulk = useMutation({
    mutationFn: async (action: 'pause' | 'resume' | 'retry' | 'delete') => {
      const ids = [...selected];
      if (ids.length === 0) return;
      await api.post(`/jobs/${action}`, { ids });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.isNotMounted) {
        toast.push({
          tone: 'info',
          title: 'API not yet mounted',
          description: `The /jobs/${'action'} route is not available on this server build.`,
        });
      } else {
        toast.push({ tone: 'error', title: 'Action failed', description: error instanceof Error ? error.message : 'Unknown error' });
      }
    },
  });

  const allSelected = rows.length > 0 && selected.size === rows.length;
  const someSelected = selected.size > 0 && !allSelected;

  const toggleAll = (): void => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const toggle = (id: number): void =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const counts = useMemo(() => {
    const byState = new Map<JobState, number>();
    for (const row of rows) byState.set(row.state, (byState.get(row.state) ?? 0) + 1);
    return byState;
  }, [rows]);

  return (
    <Page
      header={{
        title: 'Downloads',
        description: 'The download queue. Each row is a durable job with its own state machine; bulk actions apply to the selected rows.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Jobs API' },
      }}
    >
      {notMounted ? (
        <EmptyState
          title="Download queue API not yet mounted"
          description="The dashboard is ready: the table, status chips and bulk toolbar all wire to /api/v1/jobs. This server build answers 404 on that route, so there is nothing real to show yet."
          docsLink={{ href: '/api/v1/openapi.json', label: 'Jobs API contract' }}
        />
      ) : jobs.isLoading ? (
        <SkeletonTable rows={6} cols={5} />
      ) : jobs.error ? (
        <EmptyState
          title="Could not load downloads"
          description={jobs.error instanceof Error ? jobs.error.message : 'Unexpected error.'}
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-2">
            <Checkbox
              aria-label="Select all downloads"
              checked={allSelected}
              indeterminate={someSelected}
              onChange={toggleAll}
            />
            <span className="text-sm text-fg-muted">
              {selected.size > 0 ? `${selected.size} selected` : `${rows.length} jobs`}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" disabled={selected.size === 0} loading={bulk.isPending} onClick={() => bulk.mutate('pause')} leadingIcon={<Pause className="size-3.5" aria-hidden="true" />}>
                Pause
              </Button>
              <Button size="sm" variant="outline" disabled={selected.size === 0} loading={bulk.isPending} onClick={() => bulk.mutate('resume')} leadingIcon={<Play className="size-3.5" aria-hidden="true" />}>
                Resume
              </Button>
              <Button size="sm" variant="outline" disabled={selected.size === 0} loading={bulk.isPending} onClick={() => bulk.mutate('retry')} leadingIcon={<RotateCcw className="size-3.5" aria-hidden="true" />}>
                Retry
              </Button>
              <Button size="sm" variant="danger" disabled={selected.size === 0} loading={bulk.isPending} onClick={() => bulk.mutate('delete')} leadingIcon={<Trash className="size-3.5" aria-hidden="true" />}>
                Delete
              </Button>
            </div>
          </div>

          {[...counts.entries()].length > 0 ? (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {[...counts.entries()].map(([state, n]) => (
                <Badge key={state} tone={STATE_TONE[state]} dot>
                  {state}: {n}
                </Badge>
              ))}
            </div>
          ) : null}

          <Table<JobView>
            rows={rows}
            rowKey={(j) => j.id}
            empty="No downloads in the queue."
            columns={[
              {
                key: 'select',
                header: '',
                className: 'w-10',
                render: (j) => <Checkbox aria-label={`Select job ${j.id}`} checked={selected.has(j.id)} onChange={() => toggle(j.id)} />,
              },
              { key: 'id', header: 'Job', render: (j) => <span className="font-mono text-xs text-fg-muted">#{j.id}</span> },
              { key: 'image', header: 'Image', render: (j) => <span className="truncate font-mono text-xs">{j.imageKey ?? '—'}</span> },
              {
                key: 'state',
                header: 'State',
                render: (j) => (
                  <Badge tone={STATE_TONE[j.state as JobState] ?? 'neutral'} dot>
                    {j.state}
                  </Badge>
                ),
              },
              {
                key: 'progress',
                header: 'Progress',
                align: 'right',
                render: (j) => {
                  const pct = j.bytesTotal ? Math.round((j.bytesDone / j.bytesTotal) * 100) : null;
                  return <span className="font-mono text-xs text-fg-muted">{pct === null ? `${j.bytesDone}B` : `${pct}%`}</span>;
                },
              },
            ]}
          />
        </>
      )}
    </Page>
  );
}
