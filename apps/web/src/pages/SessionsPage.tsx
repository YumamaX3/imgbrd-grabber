import { RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { ApiError } from '../api/client';
import { useMonitorRuns } from '../api/queries';
import type { MonitorRunView } from '../api/types';

const STATUS_TONE = { running: 'info', success: 'success', failed: 'danger', skipped: 'neutral' } as const;

export function SessionsPage() {
  const runs = useMonitorRuns();
  const rows = runs.data ?? [];

  return (
    <Page header={{ title: 'Sessions', description: 'There is no session store on this server. Searches run statelessly (POST /search) and leave no session record — so this page shows the closest real execution history: recent monitor runs.', apiDocs: { href: '/api/v1/openapi.json', label: 'Monitors API' }, actions: (<Button variant="outline" onClick={() => void runs.refetch()} loading={runs.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>Refresh</Button>) }}>
      <div className="mb-4 rounded-lg border border-border bg-surface p-4 text-sm text-fg-muted" role="note">
        <p className="font-medium text-fg">No search sessions exist to list.</p>
        <p className="mt-1">Each search is a single stateless <span className="font-mono text-xs">POST /search</span> request: the server keeps no per-search session, so nothing here is invented and no fake session rows are shown. Below is <span className="font-medium text-fg">Recent monitor runs (search executions)</span> from <span className="font-mono text-xs">GET /runs</span> — the real, recorded executions this server keeps.</p>
      </div>
      <h2 className="mb-2 text-base font-semibold text-fg">Recent monitor runs (search executions)</h2>
      {runs.isLoading ? <SkeletonTable rows={6} cols={6} /> : runs.error ? (
        <EmptyState title="Monitor runs could not be loaded" description={runs.error instanceof ApiError ? `${runs.error.code}: ${runs.error.message}` : 'An unexpected error occurred.'} docsLink={{ href: '/api/v1/openapi.json', label: 'Check the monitors contract' }} />
      ) : rows.length === 0 ? (
        <EmptyState title="No monitor runs yet" description="Once a monitor runs, its execution (status, new items, downloads, errors) will appear here. Searches themselves remain stateless and are never listed as sessions." />
      ) : (
        <Table<MonitorRunView> rows={rows} rowKey={(r) => `${r.monitorId}-${r.startedAt}-${r.status}`} empty="No monitor runs yet." caption="Recorded monitor executions from GET /runs — not search sessions." columns={[
          { key: 'monitor', header: 'Monitor', render: (r) => <span className="font-mono text-xs">{r.monitorId}</span> },
          { key: 'started', header: 'Started', render: (r) => <span className="text-xs text-fg-muted">{r.startedAt}</span> },
          { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'} dot>{r.status}</Badge> },
          { key: 'new', header: 'New', align: 'right', render: (r) => r.newCount },
          { key: 'downloaded', header: 'Downloaded', align: 'right', render: (r) => r.downloadedCount },
          { key: 'errors', header: 'Errors', align: 'right', render: (r) => r.errorCount },
          { key: 'duration', header: 'Duration', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.durationMs} ms</span> },
          { key: 'error', header: 'Error', render: (r) => <span className="text-xs text-danger">{r.error ?? '—'}</span> },
        ]} />
      )}
    </Page>
  );
}
