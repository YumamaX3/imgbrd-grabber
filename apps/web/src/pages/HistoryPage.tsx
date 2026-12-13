import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Select } from '../components/Select';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { api } from '../api/client';
import { useMonitorRuns } from '../api/queries';
import type { JobView } from '../api/types';

type Origin = 'Download' | 'Monitor run';
interface HistoryEntry { key: string; time: string; origin: Origin; label: string; detail: string; status: string; }
interface DownloadsResponse { jobs: JobView[]; }

export function HistoryPage() {
  const [filter, setFilter] = useState<'all' | 'downloads' | 'monitors'>('all');
  // Durable jobs via GET /downloads?limit=50 -> { jobs: [...] }.
  const jobs = useQuery({
    queryKey: ['downloads'],
    queryFn: async () => {
      const envelope = await api.get<DownloadsResponse>('/downloads', { query: { limit: 50 } });
      return Array.isArray(envelope?.jobs) ? envelope.jobs : [];
    },
    retry: false,
  });
  const runs = useMonitorRuns();

  const entries = useMemo<HistoryEntry[]>(() => {
    const fromJobs: HistoryEntry[] = (jobs.data ?? []).map((j) => ({
      key: `job-${j.id}`, time: j.createdAt, origin: 'Download',
      label: j.imageKey ?? `Job #${j.id}`,
      detail: [j.sourceId, j.targetPath].filter(Boolean).join(' · ') || '—',
      status: j.state,
    }));
    const fromRuns: HistoryEntry[] = (runs.data ?? []).map((r, i) => ({
      key: `run-${r.monitorId}-${r.startedAt}-${i}`, time: r.startedAt, origin: 'Monitor run',
      label: `Monitor ${r.monitorId}`,
      detail: `${r.newCount} new · ${r.downloadedCount} downloaded · ${r.errorCount} errors`,
      status: r.status,
    }));
    return [...fromJobs, ...fromRuns].sort((a, b) => b.time.localeCompare(a.time));
  }, [jobs.data, runs.data]);

  const visible = filter === 'all' ? entries : entries.filter((e) => (filter === 'downloads' ? e.origin === 'Download' : e.origin === 'Monitor run'));
  const loading = jobs.isLoading || runs.isLoading;

  return (
    <Page header={{ title: 'History', description: 'A timeline composed from real records only: download jobs (GET /downloads) and monitor runs (GET /runs), merged newest-first and labelled by origin. There is no unified history endpoint on this server.', apiDocs: { href: '/api/v1/openapi.json', label: 'Downloads & monitors API' }, actions: (<Button variant="outline" onClick={() => { void jobs.refetch(); void runs.refetch(); }} loading={jobs.isFetching || runs.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>Refresh</Button>) }}>
      <div className="mb-4 max-w-xs">
        <Select aria-label="Filter history by origin" options={[{ value: 'all', label: 'All origins' }, { value: 'downloads', label: 'Downloads' }, { value: 'monitors', label: 'Monitor runs' }]} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} />
      </div>
      {loading ? <SkeletonTable rows={6} cols={5} /> : jobs.error && !runs.data?.length ? (
        <EmptyState title="History could not be loaded" description={jobs.error instanceof Error ? jobs.error.message : 'Unexpected error.'} />
      ) : visible.length === 0 ? (
        <EmptyState title="No history yet" description="Download jobs and monitor runs will appear here, labelled by origin, once they exist." />
      ) : (
        <>
          <Table<HistoryEntry> rows={visible} rowKey={(e) => e.key} empty="No entries for this filter." caption="Merged from GET /downloads and GET /runs; each row labels its origin." columns={[
            { key: 'time', header: 'Time', render: (e) => <span className="whitespace-nowrap text-xs text-fg-muted">{e.time}</span> },
            { key: 'origin', header: 'Origin', render: (e) => <Badge tone={e.origin === 'Download' ? 'info' : 'accent'} dot>{e.origin}</Badge> },
            { key: 'label', header: 'Entry', render: (e) => <span className="font-medium text-fg">{e.label}</span> },
            { key: 'detail', header: 'Detail', render: (e) => <span className="text-xs text-fg-muted">{e.detail}</span> },
            { key: 'status', header: 'Status', render: (e) => <Badge tone={e.status === 'completed' || e.status === 'success' ? 'success' : e.status === 'failed' ? 'danger' : 'neutral'} dot>{e.status}</Badge> },
          ]} />
        </>
      )}
    </Page>
  );
}
