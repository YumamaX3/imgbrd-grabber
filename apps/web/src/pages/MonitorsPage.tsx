import { useState } from 'react';
import { Eye, Pause, Pencil, Play, Plus, RefreshCw, Trash } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Select } from '../components/Select';
import { Checkbox } from '../components/Checkbox';
import { Modal } from '../components/Modal';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import {
  useAuthStatus,
  useCreateMonitor,
  useCurrentUser,
  useDeleteMonitor,
  useMonitorRuns,
  useMonitors,
  usePatchMonitor,
  useRunMonitor,
} from '../api/queries';
import type { MonitorFields, MonitorRunView, MonitorView, NotificationPolicy } from '../api/types';

const POLICIES: readonly { value: NotificationPolicy; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'errors', label: 'Errors only' },
  { value: 'new', label: 'New items' },
  { value: 'always', label: 'Always' },
];

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : 'Unexpected error.';
}

interface FormState { name: string; query: string; intervalMinutes: string; autoDownload: boolean; maxItemsPerRun: string; notificationPolicy: NotificationPolicy; }
const BLANK: FormState = { name: '', query: '', intervalMinutes: '60', autoDownload: false, maxItemsPerRun: '', notificationPolicy: 'new' };

function toFields(f: FormState): MonitorFields | string {
  if (!f.name.trim()) return 'Name is required.';
  if (!f.query.trim()) return 'Query is required.';
  const interval = Number(f.intervalMinutes);
  if (!Number.isFinite(interval) || interval <= 0) return 'Interval must be a positive number of minutes.';
  const body: MonitorFields = { name: f.name.trim(), query: f.query.trim(), intervalMinutes: interval, autoDownload: f.autoDownload, notificationPolicy: f.notificationPolicy };
  if (f.maxItemsPerRun.trim() !== '') {
    const max = Number(f.maxItemsPerRun);
    if (!Number.isFinite(max) || max <= 0) return 'Max items per run must be a positive number, or left blank for unlimited.';
    body.maxItemsPerRun = Math.floor(max);
  } else body.maxItemsPerRun = null;
  return body;
}

export function MonitorsPage() {
  const toast = useToast();
  const userQ = useCurrentUser();
  const statusQ = useAuthStatus();
  const monitorsQ = useMonitors();
  const createM = useCreateMonitor();
  const patchM = usePatchMonitor();
  const deleteM = useDeleteMonitor();
  const runM = useRunMonitor();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorView | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [formError, setFormError] = useState<string | null>(null);
  const [runsFor, setRunsFor] = useState<MonitorView | null>(null);
  const [toDelete, setToDelete] = useState<MonitorView | null>(null);
  const runsQ = useMonitorRuns(runsFor?.id);

  // Admin-only writes when auth is required; when auth is off the API is open.
  const canWrite = !statusQ.data?.authRequired || userQ.data?.role === 'admin' || userQ.isLoading || statusQ.isLoading;
  const readOnlyHint = !canWrite ? 'Read-only: sign in as admin to create or change monitors.' : null;

  const openCreate = (): void => { setEditing(null); setForm(BLANK); setFormError(null); setFormOpen(true); };
  const openEdit = (m: MonitorView): void => {
    setEditing(m);
    setForm({ name: m.name ?? '', query: m.query ?? '', intervalMinutes: String(m.intervalMinutes ?? 60), autoDownload: Boolean(m.autoDownload), maxItemsPerRun: m.maxItemsPerRun == null ? '' : String(m.maxItemsPerRun), notificationPolicy: (m.notificationPolicy as NotificationPolicy) ?? 'new' });
    setFormError(null); setFormOpen(true);
  };
  const submit = async (): Promise<void> => {
    const fields = toFields(form);
    if (typeof fields === 'string') { setFormError(fields); return; }
    try {
      if (editing) { await patchM.mutateAsync({ id: editing.id, body: fields }); toast.push({ tone: 'success', title: 'Monitor updated', description: fields.name }); }
      else { await createM.mutateAsync(fields); toast.push({ tone: 'success', title: 'Monitor created', description: fields.name }); }
      setFormOpen(false);
    } catch (e) { setFormError(errMsg(e)); toast.push({ tone: 'error', title: editing ? 'Update failed' : 'Create failed', description: errMsg(e) }); }
  };
  const doRun = async (m: MonitorView): Promise<void> => {
    try { const r = await runM.mutateAsync(m.id); const outcome = (r as { outcome?: unknown })?.outcome; toast.push({ tone: 'success', title: `“${m.name}” run started`, description: outcome === undefined ? undefined : typeof outcome === 'string' ? outcome : JSON.stringify(outcome).slice(0, 200) }); }
    catch (e) { toast.push({ tone: 'error', title: 'Run failed', description: errMsg(e) }); }
  };
  const doToggle = async (m: MonitorView): Promise<void> => {
    try { await patchM.mutateAsync({ id: m.id, body: { enabled: !m.enabled } }); toast.push({ tone: 'success', title: m.enabled ? `“${m.name}” paused` : `“${m.name}” resumed` }); }
    catch (e) { toast.push({ tone: 'error', title: 'Could not change state', description: errMsg(e) }); }
  };
  const doDelete = async (): Promise<void> => {
    if (!toDelete) return;
    try { await deleteM.mutateAsync(toDelete.id); toast.push({ tone: 'success', title: 'Monitor deleted', description: toDelete.name }); setToDelete(null); }
    catch (e) { toast.push({ tone: 'error', title: 'Delete failed', description: errMsg(e) }); }
  };

  const set = (patch: Partial<FormState>): void => setForm((f) => ({ ...f, ...patch }));
  const rows = monitorsQ.data ?? [];
  const saving = createM.isPending || patchM.isPending;

  return (
    <Page header={{ title: 'Monitors', description: 'Recurring searches that watch sources on an interval and optionally download new finds.', apiDocs: { href: '/api/v1/openapi.json', label: 'Monitors API' }, actions: (<>
      <Button variant="outline" onClick={() => void monitorsQ.refetch()} loading={monitorsQ.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden />}>Refresh</Button>
      <Button onClick={openCreate} disabled={!canWrite} leadingIcon={<Plus className="size-4" aria-hidden />}>New monitor</Button>
    </>) }}>
      {readOnlyHint ? <p className="mb-3 text-sm text-warning">{readOnlyHint}</p> : null}
      {monitorsQ.isLoading ? <SkeletonTable rows={6} cols={5} /> : monitorsQ.error ? (
        <EmptyState title="Monitors could not be loaded" description={errMsg(monitorsQ.error)} docsLink={{ href: '/api/v1/openapi.json', label: 'Monitors API contract' }} />
      ) : rows.length === 0 ? (
        <EmptyState title="No monitors yet" description="Create a monitor to watch a query on an interval. Runs and next-run times will appear here." action={canWrite ? <Button onClick={openCreate} leadingIcon={<Plus className="size-4" aria-hidden />}>New monitor</Button> : undefined} />
      ) : (
        <Table<MonitorView> rows={rows} rowKey={(m) => m.id} empty="No monitors yet." columns={[
          { key: 'name', header: 'Monitor', render: (m) => (<div className="flex flex-col"><span className="font-medium text-fg">{m.name}</span><span className="truncate font-mono text-xs text-fg-subtle">{m.query}</span></div>) },
          { key: 'state', header: 'State', render: (m) => <Badge tone={m.enabled ? 'success' : 'neutral'} dot>{m.enabled ? 'enabled' : 'paused'}</Badge> },
          { key: 'interval', header: 'Every', align: 'right', render: (m) => <span className="font-mono text-xs text-fg-muted">{m.intervalMinutes} min</span> },
          { key: 'auto', header: 'Auto-download', render: (m) => <span className="text-xs text-fg-muted">{m.autoDownload ? `yes${m.maxItemsPerRun != null ? ` (max ${m.maxItemsPerRun})` : ''}` : 'no'}</span> },
          { key: 'schedule', header: 'Last / next run', render: (m) => (<div className="flex flex-col font-mono text-xs text-fg-muted"><span>last: {fmtDate(m.lastRunAt)}</span><span>next: {fmtDate(m.nextRunAt)}</span></div>) },
          { key: 'actions', header: 'Actions', align: 'right', render: (m) => (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <Button size="sm" variant="outline" disabled={!canWrite || runM.isPending} onClick={() => void doRun(m)} leadingIcon={<Play className="size-3.5" aria-hidden />}>Run now</Button>
              <Button size="sm" variant="outline" disabled={!canWrite || patchM.isPending} onClick={() => void doToggle(m)} leadingIcon={m.enabled ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}>{m.enabled ? 'Pause' : 'Resume'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setRunsFor(m)} leadingIcon={<Eye className="size-3.5" aria-hidden />}>History</Button>
              <Button size="sm" variant="ghost" disabled={!canWrite} onClick={() => openEdit(m)} leadingIcon={<Pencil className="size-3.5" aria-hidden />}>Edit</Button>
              <Button size="sm" variant="danger" disabled={!canWrite || deleteM.isPending} onClick={() => setToDelete(m)} leadingIcon={<Trash className="size-3.5" aria-hidden />}>Delete</Button>
            </div>) },
        ]} />
      )}

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? `Edit “${editing.name}”` : 'New monitor'} description="Watch this query on an interval." footer={<>
        <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
        <Button onClick={() => void submit()} loading={saving}>{editing ? 'Save changes' : 'Create monitor'}</Button>
      </>}>
        <div className="flex flex-col gap-3">
          {formError ? <p role="alert" className="text-sm text-danger">{formError}</p> : null}
          <Input label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Touhou new art" />
          <Input label="Query" value={form.query} onChange={(e) => set({ query: e.target.value })} placeholder="Search query passed to sources" hint="The same query syntax Explore uses." />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Interval (minutes)" type="number" min={1} value={form.intervalMinutes} onChange={(e) => set({ intervalMinutes: e.target.value })} />
            <Input label="Max items per run" type="number" min={1} value={form.maxItemsPerRun} onChange={(e) => set({ maxItemsPerRun: e.target.value })} hint="Leave blank for unlimited." />
          </div>
          <Select label="Notification policy" value={form.notificationPolicy} onChange={(e) => set({ notificationPolicy: e.target.value as NotificationPolicy })} options={POLICIES} />
          <Checkbox label="Auto-download new finds" description="Queue downloads for items a run discovers." checked={form.autoDownload} onChange={(e) => set({ autoDownload: e.target.checked })} />
        </div>
      </Modal>

      <Modal open={runsFor !== null} onClose={() => setRunsFor(null)} title={runsFor ? `Run history — ${runsFor.name}` : 'Run history'} size="lg">
        {runsQ.isLoading ? <SkeletonTable rows={4} cols={4} /> : runsQ.error ? <p className="text-sm text-danger">{errMsg(runsQ.error)}</p> : (
          <Table<MonitorRunView> rows={runsQ.data ?? []} rowKey={(r) => `${r.monitorId}-${r.startedAt}-${r.status}`} empty="No runs recorded for this monitor yet." columns={[
            { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'success' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'running' ? 'accent' : 'neutral'} dot>{r.status}</Badge> },
            { key: 'started', header: 'Started', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtDate(r.startedAt)}</span> },
            { key: 'counts', header: 'New / downloaded', align: 'right', render: (r) => <span className="font-mono text-xs text-fg-muted">{r.newCount ?? '—'} / {r.downloadedCount ?? '—'}</span> },
            { key: 'error', header: 'Error', render: (r) => <span className="text-xs text-danger">{r.error ?? ''}</span> },
          ]} />
        )}
      </Modal>

      <Modal open={toDelete !== null} onClose={() => setToDelete(null)} title="Delete monitor?" description={toDelete ? `“${toDelete.name}” will stop being watched. Past run history is kept by the scheduler.` : undefined} footer={<>
        <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => void doDelete()} loading={deleteM.isPending}>Delete</Button>
      </>} />
    </Page>
  );
}
