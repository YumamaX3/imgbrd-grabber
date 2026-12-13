import { useState } from 'react';
import { Eye, Pencil, Play, Plus, RefreshCw, Trash } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Checkbox } from '../components/Checkbox';
import { Modal } from '../components/Modal';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import {
  useAuthStatus,
  useAutomationRuns,
  useAutomations,
  useCreateAutomation,
  useCurrentUser,
  useDeleteAutomation,
  usePatchAutomation,
  useRunAutomation,
} from '../api/queries';
import type { AutomationFields, AutomationView } from '../api/types';

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : 'Unexpected error.';
}

function fmtDate(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

function summarize(definition: unknown): string {
  try {
    const s = JSON.stringify(definition) ?? '';
    return s.length > 140 ? `${s.slice(0, 140)}…` : s;
  } catch {
    return '—';
  }
}

function pickText(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number') return String(v);
  }
  return '—';
}

interface FormState { name: string; definition: string; enabled: boolean }
const BLANK: FormState = { name: '', definition: '{\n  \n}', enabled: true };

export function AutomationsPage() {
  const toast = useToast();
  const userQ = useCurrentUser();
  const statusQ = useAuthStatus();
  const listQ = useAutomations();
  const createM = useCreateAutomation();
  const patchM = usePatchAutomation();
  const deleteM = useDeleteAutomation();
  const runM = useRunAutomation();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AutomationView | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [formError, setFormError] = useState<string | null>(null);
  const [runsFor, setRunsFor] = useState<AutomationView | null>(null);
  const [toDelete, setToDelete] = useState<AutomationView | null>(null);
  const runsQ = useAutomationRuns(runsFor?.id ?? null);

  // Admin-only writes when auth is required; when auth is off the API is open.
  const canWrite = !statusQ.data?.authRequired || userQ.data?.role === 'admin' || userQ.isLoading || statusQ.isLoading;
  const readOnlyHint = !canWrite ? 'Read-only: sign in as admin to create or change automations.' : null;

  const openCreate = (): void => { setEditing(null); setForm(BLANK); setFormError(null); setFormOpen(true); };
  const openEdit = (a: AutomationView): void => {
    setEditing(a);
    setForm({ name: a.name ?? '', definition: JSON.stringify(a.definition ?? {}, null, 2), enabled: Boolean(a.enabled) });
    setFormError(null);
    setFormOpen(true);
  };

  const submit = async (): Promise<void> => {
    if (!form.name.trim()) {
      setFormError('Name is required.');
      toast.push({ tone: 'error', title: 'Name is required' });
      return;
    }
    let definition: unknown;
    try {
      definition = JSON.parse(form.definition) as unknown;
    } catch (e) {
      const msg = `Definition is not valid JSON: ${e instanceof Error ? e.message : 'parse error'}`;
      setFormError(msg);
      toast.push({ tone: 'error', title: 'Invalid definition JSON', description: msg });
      return;
    }
    const body: AutomationFields = { name: form.name.trim(), enabled: form.enabled, definition };
    try {
      if (editing) {
        await patchM.mutateAsync({ id: editing.id, body });
        toast.push({ tone: 'success', title: 'Automation updated', description: body.name });
      } else {
        await createM.mutateAsync(body);
        toast.push({ tone: 'success', title: 'Automation created', description: body.name });
      }
      setFormOpen(false);
    } catch (e) {
      setFormError(errMsg(e));
      toast.push({ tone: 'error', title: editing ? 'Update failed' : 'Create failed', description: errMsg(e) });
    }
  };

  const doRun = async (a: AutomationView): Promise<void> => {
    try {
      const r = await runM.mutateAsync(a.id);
      const exec = (r as { execution?: unknown })?.execution;
      toast.push({
        tone: 'success',
        title: `“${a.name}” run started`,
        description: exec === undefined ? undefined : typeof exec === 'string' ? exec : summarize(exec),
      });
    } catch (e) {
      toast.push({ tone: 'error', title: 'Run failed', description: errMsg(e) });
    }
  };

  const doDelete = async (): Promise<void> => {
    if (!toDelete) return;
    try {
      await deleteM.mutateAsync(toDelete.id);
      toast.push({ tone: 'success', title: 'Automation deleted', description: toDelete.name });
      setToDelete(null);
    } catch (e) {
      toast.push({ tone: 'error', title: 'Delete failed', description: errMsg(e) });
    }
  };

  const set = (patch: Partial<FormState>): void => setForm((f) => ({ ...f, ...patch }));
  const rows = listQ.data ?? [];
  const saving = createM.isPending || patchM.isPending;

  return (
    <Page header={{ title: 'Automations', description: 'Chained rules with JSON definitions. Create, edit, run and inspect the run history of each automation.', apiDocs: { href: '/api/v1/openapi.json', label: 'Automations API' }, actions: (<>
      <Button variant="outline" onClick={() => void listQ.refetch()} loading={listQ.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden />}>Refresh</Button>
      <Button onClick={openCreate} disabled={!canWrite} leadingIcon={<Plus className="size-4" aria-hidden />}>New automation</Button>
    </>) }}>
      {readOnlyHint ? <p className="mb-3 text-sm text-warning">{readOnlyHint}</p> : null}
      {listQ.isLoading ? <SkeletonTable rows={6} cols={4} /> : listQ.error ? (
        <EmptyState title="Automations could not be loaded" description={errMsg(listQ.error)} docsLink={{ href: '/api/v1/openapi.json', label: 'Automations API contract' }} />
      ) : rows.length === 0 ? (
        <EmptyState title="No automations yet" description="Create an automation with a JSON definition to chain actions together. Runs will appear here once they execute." action={canWrite ? <Button onClick={openCreate} leadingIcon={<Plus className="size-4" aria-hidden />}>New automation</Button> : undefined} />
      ) : (
        <Table<AutomationView> rows={rows} rowKey={(a) => a.id} empty="No automations yet." columns={[
          { key: 'name', header: 'Automation', render: (a) => (<div className="flex flex-col"><span className="font-medium text-fg">{a.name}</span><span className="font-mono text-xs text-fg-subtle">#{a.id}</span></div>) },
          { key: 'state', header: 'State', render: (a) => <Badge tone={a.enabled ? 'success' : 'neutral'} dot>{a.enabled ? 'enabled' : 'disabled'}</Badge> },
          { key: 'definition', header: 'Definition', render: (a) => <span className="block max-w-md truncate font-mono text-xs text-fg-muted" title={summarize(a.definition)}>{summarize(a.definition)}</span> },
          { key: 'updated', header: 'Updated', render: (a) => <span className="font-mono text-xs text-fg-muted">{fmtDate(a.updatedAt)}</span> },
          { key: 'actions', header: 'Actions', align: 'right', render: (a) => (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              <Button size="sm" variant="outline" disabled={!canWrite || runM.isPending} onClick={() => void doRun(a)} leadingIcon={<Play className="size-3.5" aria-hidden />}>Run</Button>
              <Button size="sm" variant="ghost" onClick={() => setRunsFor(a)} leadingIcon={<Eye className="size-3.5" aria-hidden />}>Runs</Button>
              <Button size="sm" variant="ghost" disabled={!canWrite} onClick={() => openEdit(a)} leadingIcon={<Pencil className="size-3.5" aria-hidden />}>Edit</Button>
              <Button size="sm" variant="danger" disabled={!canWrite || deleteM.isPending} onClick={() => setToDelete(a)} leadingIcon={<Trash className="size-3.5" aria-hidden />}>Delete</Button>
            </div>) },
        ]} />
      )}

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? `Edit “${editing.name}”` : 'New automation'} description="The definition must be valid JSON; the server validates it again on save." size="lg" footer={<>
        <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
        <Button onClick={() => void submit()} loading={saving}>{editing ? 'Save changes' : 'Create automation'}</Button>
      </>}>
        <div className="flex flex-col gap-3">
          {formError ? <p role="alert" className="text-sm text-danger">{formError}</p> : null}
          <Input label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. nightly cleanup" />
          <div className="flex w-full flex-col gap-1.5">
            <label htmlFor="automation-definition" className="text-sm font-medium text-fg">Definition (JSON)</label>
            <textarea
              id="automation-definition"
              value={form.definition}
              onChange={(e) => set({ definition: e.target.value })}
              rows={10}
              spellCheck={false}
              className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs text-fg placeholder:text-fg-subtle transition-colors focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              placeholder={'{\n  "steps": []\n}'}
            />
            <p className="text-xs text-fg-subtle">Parsed locally before submit; invalid JSON is refused with an error toast.</p>
          </div>
          <Checkbox label="Enabled" description="Run this automation when triggered." checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        </div>
      </Modal>

      <Modal open={runsFor !== null} onClose={() => setRunsFor(null)} title={runsFor ? `Runs — ${runsFor.name}` : 'Runs'} description="Recent executions returned by the runs endpoint." size="lg">
        {runsQ.isLoading ? <SkeletonTable rows={4} cols={3} /> : runsQ.error ? <p className="text-sm text-danger">{errMsg(runsQ.error)}</p> : (
          <Table<Record<string, unknown>> rows={runsQ.data ?? []} rowKey={(r: Record<string, unknown>) => `${pickText(r, ['id', 'startedAt', 'createdAt', 'at'])}-${summarize(r).slice(0, 80)}`} empty="No runs recorded for this automation yet." columns={[
            { key: 'when', header: 'When', render: (r) => <span className="font-mono text-xs text-fg-muted">{fmtDate(pickText(r, ['startedAt', 'createdAt', 'at', 'finishedAt']))}</span> },
            { key: 'status', header: 'Status', render: (r) => { const s = pickText(r, ['status', 'state', 'outcome']); return s === '—' ? <span className="text-xs text-fg-muted">—</span> : <Badge tone={s === 'success' || s === 'completed' ? 'success' : s === 'failed' || s === 'error' ? 'danger' : 'neutral'} dot>{s}</Badge>; } },
            { key: 'detail', header: 'Detail', render: (r) => <span className="block max-w-md truncate font-mono text-xs text-fg-muted" title={summarize(r)}>{summarize(r)}</span> },
          ]} />
        )}
      </Modal>

      <Modal open={toDelete !== null} onClose={() => setToDelete(null)} title="Delete automation?" description={toDelete ? `“${toDelete.name}” will be removed. Its definition cannot be recovered.` : undefined} footer={<>
        <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => void doDelete()} loading={deleteM.isPending}>Delete</Button>
      </>} />
    </Page>
  );
}
