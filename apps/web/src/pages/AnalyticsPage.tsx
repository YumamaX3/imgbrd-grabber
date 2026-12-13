import { useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Select } from '../components/Select';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable, SkeletonCard } from '../components/Skeleton';
import { ApiError } from '../api/client';
import {
  useAnalyticsOverview,
  useDownloadsByDay,
  useDownloadsBySource,
  useMonitorRunStats,
  useSourceHealth,
  useStorageByExt,
} from '../api/queries';
import type { DayCount, MonitorRunRow, SourceCount, SourceHealthRow, StorageByExtRow } from '../api/types';

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : 'Unexpected error.';
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function fmtBytes(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)} ${units[i]}`;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4">
      <span className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{label}</span>
      <span className="text-2xl font-semibold text-fg">{value}</span>
      {hint ? <span className="text-xs text-fg-muted">{hint}</span> : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold text-fg">{title}</h2>
      {children}
    </section>
  );
}

export function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const overviewQ = useAnalyticsOverview();
  const byDayQ = useDownloadsByDay(days);
  const bySourceQ = useDownloadsBySource();
  const monitorRunsQ = useMonitorRunStats();
  const healthQ = useSourceHealth();
  const storageQ = useStorageByExt();

  const refreshAll = (): void => {
    void overviewQ.refetch();
    void byDayQ.refetch();
    void bySourceQ.refetch();
    void monitorRunsQ.refetch();
    void healthQ.refetch();
    void storageQ.refetch();
  };
  const refreshing = overviewQ.isFetching || byDayQ.isFetching || bySourceQ.isFetching || monitorRunsQ.isFetching || healthQ.isFetching || storageQ.isFetching;

  const ov = overviewQ.data;
  const downloads = ov?.downloads;
  const library = ov?.library;
  const dayRows: DayCount[] = byDayQ.data ?? [];
  const maxDay = dayRows.reduce((m, r) => Math.max(m, r.total ?? 0), 0);
  const monitorRows: MonitorRunRow[] = monitorRunsQ.data ?? [];
  const monitorTotals = monitorRows.reduce(
    (acc, r) => ({ runs: acc.runs + (r.totalRuns ?? 0), success: acc.success + (r.successCount ?? 0), errors: acc.errors + (r.errorCount ?? 0) }),
    { runs: 0, success: 0, errors: 0 },
  );

  const kpis: { label: string; value: string; hint?: string }[] = ov
    ? [
        { label: 'Downloads', value: String(downloads?.total ?? '—'), hint: downloads ? `${downloads.completed} completed · ${downloads.failed} failed · ${downloads.duplicate} duplicate` : undefined },
        { label: 'Completed', value: String(downloads?.completed ?? '—') },
        { label: 'Failed', value: String(downloads?.failed ?? '—') },
        { label: 'Duplicates', value: String(downloads?.duplicate ?? '—') },
        { label: 'Library files', value: String(library?.files ?? '—'), hint: library ? fmtBytes(library.bytes) : undefined },
        { label: 'Library bytes', value: fmtBytes(library?.bytes) },
        { label: 'Active monitors', value: String(ov.activeMonitors ?? '—') },
        { label: 'Sources enabled', value: String(ov.sourcesEnabled ?? '—') },
        { label: 'Images', value: String(ov.images ?? '—') },
      ]
    : [];

  return (
    <Page header={{ title: 'Analytics', description: 'Downloads, library storage, source health and monitor activity — measured from the API, never invented.', apiDocs: { href: '/api/v1/openapi.json', label: 'Analytics API' }, actions: (
      <Button variant="outline" onClick={refreshAll} loading={refreshing} leadingIcon={<RefreshCw className="size-4" aria-hidden />}>Refresh</Button>
    ) }}>
      <div className="flex flex-col gap-8">
        <Section title="Overview">
          {overviewQ.isLoading ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><SkeletonCard lines={2} /><SkeletonCard lines={2} /><SkeletonCard lines={2} /><SkeletonCard lines={2} /></div>
          ) : overviewQ.error ? (
            <EmptyState compact title="Overview could not be loaded" description={errMsg(overviewQ.error)} />
          ) : ov ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {kpis.map((k) => <Kpi key={k.label} label={k.label} value={k.value} hint={k.hint} />)}
              </div>
              {ov.jobsByState && Object.keys(ov.jobsByState).length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(ov.jobsByState).map(([state, n]) => (
                    <Badge key={state} tone="neutral" dot>{state}: {String(n)}</Badge>
                  ))}
                </div>
              ) : <p className="text-sm text-fg-muted">No jobs by state reported.</p>}
            </>
          ) : <p className="text-sm text-fg-muted">No overview data returned.</p>}
        </Section>

        <Section title="Downloads by day">
          <div className="w-48">
            <Select label="Range" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} options={[
              { value: '7', label: 'Last 7 days' },
              { value: '30', label: 'Last 30 days' },
              { value: '90', label: 'Last 90 days' },
            ]} />
          </div>
          {byDayQ.isLoading ? <SkeletonTable rows={5} cols={3} /> : byDayQ.error ? (
            <EmptyState compact title="Downloads by day could not be loaded" description={errMsg(byDayQ.error)} />
          ) : dayRows.length === 0 ? (
            <EmptyState compact title="No downloads in this range" description={`No day counts were returned for the last ${days} days yet.`} />
          ) : (
            <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface p-4">
              {dayRows.map((r) => {
                const pct = maxDay > 0 ? Math.max(2, Math.round(((r.total ?? 0) / maxDay) * 100)) : 0;
                return (
                  <div key={r.day} className="flex items-center gap-3 text-xs">
                    <span className="w-24 shrink-0 font-mono text-fg-muted">{r.day}</span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-surface-2" role="img" aria-label={`${r.total} downloads`}>
                      <div className="h-full rounded bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-28 shrink-0 text-right font-mono text-fg-muted">{r.total} ({r.completed} ok · {r.failed} failed)</span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        <Section title="Downloads by source">
          {bySourceQ.isLoading ? <SkeletonTable rows={5} cols={4} /> : bySourceQ.error ? (
            <EmptyState compact title="Downloads by source could not be loaded" description={errMsg(bySourceQ.error)} />
          ) : (
            <Table<SourceCount> rows={bySourceQ.data ?? []} rowKey={(r) => r.sourceId} empty="No per-source download counts yet." columns={[
              { key: 'source', header: 'Source', render: (r) => <span className="font-mono text-xs text-fg">{r.sourceId}</span> },
              { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.total}</span> },
              { key: 'completed', header: 'Completed', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.completed}</span> },
              { key: 'failed', header: 'Failed', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.failed}</span> },
              { key: 'duplicate', header: 'Duplicate', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.duplicate}</span> },
              { key: 'bytes', header: 'Bytes', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtBytes(num((r as unknown as Record<string, unknown>).bytes))}</span> },
            ]} />
          )}
        </Section>

        <Section title="Monitor runs">
          {monitorRunsQ.isLoading ? <SkeletonTable rows={5} cols={4} /> : monitorRunsQ.error ? (
            <EmptyState compact title="Monitor run stats could not be loaded" description={errMsg(monitorRunsQ.error)} />
          ) : monitorRows.length === 0 ? (
            <EmptyState compact title="No monitor runs yet" description="Once monitors run, their totals will appear here." />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Kpi label="Total runs" value={String(monitorTotals.runs)} />
                <Kpi label="Succeeded" value={String(monitorTotals.success)} />
                <Kpi label="Errors" value={String(monitorTotals.errors)} />
              </div>
              <Table<MonitorRunRow> rows={monitorRows} rowKey={(r) => String(r.monitorId)} empty="No monitor runs yet." columns={[
                { key: 'monitor', header: 'Monitor', render: (r) => (<div className="flex flex-col"><span className="font-medium text-fg">{r.monitorName ?? `Monitor ${r.monitorId}`}</span><span className="font-mono text-xs text-fg-subtle">#{r.monitorId}</span></div>) },
                { key: 'runs', header: 'Runs', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.totalRuns}</span> },
                { key: 'success', header: 'Success', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.successCount}</span> },
                { key: 'errors', header: 'Errors', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.errorCount}</span> },
                { key: 'last', header: 'Last run', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtDate(r.lastRunAt)}{r.lastStatus ? ` · ${r.lastStatus}` : ''}</span> },
              ]} />
            </>
          )}
        </Section>

        <Section title="Source health">
          {healthQ.isLoading ? <SkeletonTable rows={5} cols={4} /> : healthQ.error ? (
            <EmptyState compact title="Source health could not be loaded" description={errMsg(healthQ.error)} />
          ) : (
            <Table<SourceHealthRow> rows={healthQ.data ?? []} rowKey={(r) => r.sourceId} empty="No source health samples yet." columns={[
              { key: 'source', header: 'Source', render: (r) => <span className="font-mono text-xs text-fg">{r.sourceId}</span> },
              { key: 'requests', header: 'Requests', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.requests}</span> },
              { key: 'errors', header: 'Errors', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.errors}</span> },
              { key: 'avg', header: 'Avg latency', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.avgMs ? `${Math.round(r.avgMs)} ms` : '—'}</span> },
              { key: 'lastOk', header: 'Last OK', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtDate(r.lastOkAt)}</span> },
              { key: 'lastError', header: 'Last error', render: (r) => <span className="text-xs text-fg-muted">{r.lastError ?? '—'}</span> },
            ]} />
          )}
        </Section>

        <Section title="Storage by extension">
          {storageQ.isLoading ? <SkeletonTable rows={5} cols={3} /> : storageQ.error ? (
            <EmptyState compact title="Storage by extension could not be loaded" description={errMsg(storageQ.error)} />
          ) : (
            <Table<StorageByExtRow> rows={storageQ.data ?? []} rowKey={(r) => r.ext || 'unknown'} empty="No stored files reported yet." columns={[
              { key: 'ext', header: 'Extension', render: (r) => <span className="font-mono text-xs text-fg">{r.ext || '(none)'}</span> },
              { key: 'files', header: 'Files', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.files}</span> },
              { key: 'bytes', header: 'Bytes', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtBytes(r.bytes)}</span> },
            ]} />
          )}
        </Section>
      </div>
    </Page>
  );
}
