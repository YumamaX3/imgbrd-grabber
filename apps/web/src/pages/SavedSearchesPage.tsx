import { useState } from 'react';
import { Plus, RefreshCw, Trash } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import { useAuthStatus, useCreateSavedSearch, useCurrentUser, useDeleteSavedSearch, useSavedSearches } from '../api/queries';
import type { SavedSearchFields, SavedSearchView } from '../api/types';

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : 'Unexpected error.';
}

interface FormState { name: string; query: string; group: string; }
const BLANK: FormState = { name: '', query: '', group: '' };

function toFields(f: FormState): SavedSearchFields | string {
  if (!f.name.trim()) return 'Name is required.';
  if (!f.query.trim()) return 'Query is required.';
  const body: SavedSearchFields = { name: f.name.trim(), query: f.query.trim() };
  if (f.group.trim()) body.group = f.group.trim();
  return body;
}

export function SavedSearchesPage() {
  const toast = useToast();
  const userQ = useCurrentUser();
  const statusQ = useAuthStatus();
  const searchesQ = useSavedSearches();
  const createM = useCreateSavedSearch();
  const deleteM = useDeleteSavedSearch();

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(BLANK);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<SavedSearchView | null>(null);

  const canWrite = !statusQ.data?.authRequired || userQ.data?.role === 'admin' || userQ.isLoading || statusQ.isLoading;
  const readOnlyHint = !canWrite ? 'Read-only: sign in as admin to create or delete saved searches.' : null;

  // ExplorePage holds its query in local state and does not read a ?q= param,
  // so no "run in Explore" link is offered — a link there would silently do nothing.
  const openCreate = (): void => { setForm(BLANK); setFormError(null); setFormOpen(true); };
  const submit = async (): Promise<void> => {
    const fields = toFields(form);
    if (typeof fields === 'string') { setFormError(fields); return; }
    try { await createM.mutateAsync(fields); toast.push({ tone: 'success', title: 'Saved search created', description: fields.name }); setFormOpen(false); }
    catch (e) { setFormError(errMsg(e)); toast.push({ tone: 'error', title: 'Create failed', description: errMsg(e) }); }
  };
  const doDelete = async (): Promise<void> => {
    if (!toDelete) return;
    try { await deleteM.mutateAsync(toDelete.id); toast.push({ tone: 'success', title: 'Saved search deleted', description: toDelete.name }); setToDelete(null); }
    catch (e) { toast.push({ tone: 'error', title: 'Delete failed', description: errMsg(e) }); }
  };

  const set = (patch: Partial<FormState>): void => setForm((f) => ({ ...f, ...patch }));
  const rows = searchesQ.data ?? [];

  return (
    <Page header={{ title: 'Saved searches', description: 'Named queries kept for quick re-running from Explore.', apiDocs: { href: '/api/v1/openapi.json', label: 'Saved searches API' }, actions: (<>
      <Button variant="outline" onClick={() => void searchesQ.refetch()} loading={searchesQ.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden />}>Refresh</Button>
      <Button onClick={openCreate} disabled={!canWrite} leadingIcon={<Plus className="size-4" aria-hidden />}>New saved search</Button>
    </>) }}>
      {readOnlyHint ? <p className="mb-3 text-sm text-warning">{readOnlyHint}</p> : null}
      {searchesQ.isLoading ? <SkeletonTable rows={5} cols={4} /> : searchesQ.error ? (
        <EmptyState title="Saved searches could not be loaded" description={errMsg(searchesQ.error)} docsLink={{ href: '/api/v1/openapi.json', label: 'Saved searches API contract' }} />
      ) : rows.length === 0 ? (
        <EmptyState title="No saved searches yet" description="Save a query here so you do not have to retype it in Explore." action={canWrite ? <Button onClick={openCreate} leadingIcon={<Plus className="size-4" aria-hidden />}>New saved search</Button> : undefined} />
      ) : (
        <Table<SavedSearchView> rows={rows} rowKey={(s) => s.id} empty="No saved searches yet." columns={[
          { key: 'name', header: 'Name', render: (s) => (<div className="flex flex-col"><span className="font-medium text-fg">{s.name}</span>{s.group ? <span className="text-xs text-fg-subtle">{s.group}</span> : null}</div>) },
          { key: 'group', header: 'Group', render: (s) => s.group ? <Badge tone="info">{s.group}</Badge> : <span className="text-fg-subtle">—</span> },
          { key: 'query', header: 'Query', render: (s) => <span className="break-all font-mono text-xs">{s.query}</span> },
          { key: 'created', header: 'Saved', render: (s) => <span className="font-mono text-xs text-fg-muted">{new Date(s.createdAt).toLocaleString()}</span> },
          { key: 'actions', header: 'Actions', align: 'right', render: (s) => <Button size="sm" variant="danger" disabled={!canWrite || deleteM.isPending} onClick={() => setToDelete(s)} leadingIcon={<Trash className="size-3.5" aria-hidden />}>Delete</Button> },
        ]} />
      )}

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title="New saved search" description="Name and query are required; group is optional." footer={<>
        <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
        <Button onClick={() => void submit()} loading={createM.isPending}>Create saved search</Button>
      </>}>
        <div className="flex flex-col gap-3">
          {formError ? <p role="alert" className="text-sm text-danger">{formError}</p> : null}
          <Input label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Reimu recent" />
          <Input label="Query" value={form.query} onChange={(e) => set({ query: e.target.value })} placeholder="Search query" />
          <Input label="Group (optional)" value={form.group} onChange={(e) => set({ group: e.target.value })} placeholder="e.g. Touhou" />
          <p className="text-xs text-fg-subtle">Copy the query into Explore to run it — Explore does not yet read a query parameter from the URL.</p>
        </div>
      </Modal>

      <Modal open={toDelete !== null} onClose={() => setToDelete(null)} title="Delete saved search?" description={toDelete ? `“${toDelete.name}” will be removed.` : undefined} footer={<>
        <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => void doDelete()} loading={deleteM.isPending}>Delete</Button>
      </>} />
    </Page>
  );
}
