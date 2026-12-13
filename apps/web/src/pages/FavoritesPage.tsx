import { useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { EmptyState } from '../components/EmptyState';
import { SkeletonGrid } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import { useAuthStatus, useCreateFavorite, useCurrentUser, useDeleteFavorite, useFavorites, usePatchFavorite } from '../api/queries';
import type { FavoriteFields, FavoriteView } from '../api/types';

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return `${e.code}: ${e.message}`;
  return e instanceof Error ? e.message : 'Unexpected error.';
}

interface FormState { name: string; tags: string; group: string; thumbnail: string; }
const BLANK: FormState = { name: '', tags: '', group: '', thumbnail: '' };

function toFields(f: FormState): FavoriteFields | string {
  if (!f.tags.trim()) return 'Tags are required.';
  const body: FavoriteFields = { tags: f.tags.trim() };
  if (f.name.trim()) body.name = f.name.trim();
  if (f.group.trim()) body.group = f.group.trim();
  if (f.thumbnail.trim()) body.thumbnail = f.thumbnail.trim();
  return body;
}

export function FavoritesPage() {
  const toast = useToast();
  const userQ = useCurrentUser();
  const statusQ = useAuthStatus();
  const favoritesQ = useFavorites();
  const createM = useCreateFavorite();
  const patchM = usePatchFavorite();
  const deleteM = useDeleteFavorite();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<FavoriteView | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [formError, setFormError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<FavoriteView | null>(null);

  const canWrite = !statusQ.data?.authRequired || userQ.data?.role === 'admin' || userQ.isLoading || statusQ.isLoading;
  const readOnlyHint = !canWrite ? 'Read-only: sign in as admin to create or change favorites.' : null;

  const openCreate = (): void => { setEditing(null); setForm(BLANK); setFormError(null); setFormOpen(true); };
  const openEdit = (fav: FavoriteView): void => {
    setEditing(fav);
    setForm({ name: fav.name ?? '', tags: fav.tags ?? '', group: fav.group ?? '', thumbnail: fav.thumbnail ?? '' });
    setFormError(null); setFormOpen(true);
  };
  const submit = async (): Promise<void> => {
    const fields = toFields(form);
    if (typeof fields === 'string') { setFormError(fields); return; }
    // For edits, always send the three editable text fields (empty clears name/group).
    const body: FavoriteFields = editing
      ? { tags: fields.tags, name: form.name.trim(), group: form.group.trim(), thumbnail: form.thumbnail.trim() }
      : fields;
    try {
      if (editing) { await patchM.mutateAsync({ id: editing.id, body }); toast.push({ tone: 'success', title: 'Favorite updated', description: body.name || body.tags }); }
      else { await createM.mutateAsync(body); toast.push({ tone: 'success', title: 'Favorite created', description: body.tags }); }
      setFormOpen(false);
    } catch (e) { setFormError(errMsg(e)); toast.push({ tone: 'error', title: editing ? 'Update failed' : 'Create failed', description: errMsg(e) }); }
  };
  const doDelete = async (): Promise<void> => {
    if (!toDelete) return;
    try { await deleteM.mutateAsync(toDelete.id); toast.push({ tone: 'success', title: 'Favorite deleted', description: toDelete.name || toDelete.tags }); setToDelete(null); }
    catch (e) { toast.push({ tone: 'error', title: 'Delete failed', description: errMsg(e) }); }
  };

  const set = (patch: Partial<FormState>): void => setForm((f) => ({ ...f, ...patch }));
  const rows = favoritesQ.data ?? [];
  const saving = createM.isPending || patchM.isPending;

  return (
    <Page header={{ title: 'Favorites', description: 'Saved tag sets kept for quick re-use, optionally grouped and pictured.', apiDocs: { href: '/api/v1/openapi.json', label: 'Favorites API' }, actions: (<>
      <Button variant="outline" onClick={() => void favoritesQ.refetch()} loading={favoritesQ.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden />}>Refresh</Button>
      <Button onClick={openCreate} disabled={!canWrite} leadingIcon={<Plus className="size-4" aria-hidden />}>New favorite</Button>
    </>) }}>
      {readOnlyHint ? <p className="mb-3 text-sm text-warning">{readOnlyHint}</p> : null}
      {favoritesQ.isLoading ? <SkeletonGrid items={8} /> : favoritesQ.error ? (
        <EmptyState title="Favorites could not be loaded" description={errMsg(favoritesQ.error)} docsLink={{ href: '/api/v1/openapi.json', label: 'Favorites API contract' }} />
      ) : rows.length === 0 ? (
        <EmptyState title="No favorites yet" description="Save a tag set here to re-use it without retyping." action={canWrite ? <Button onClick={openCreate} leadingIcon={<Plus className="size-4" aria-hidden />}>New favorite</Button> : undefined} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((fav) => (
            <article key={fav.id} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
              {fav.thumbnail ? <img src={fav.thumbnail} alt={fav.name ?? fav.tags} className="h-32 w-full rounded-md object-cover" loading="lazy" /> : null}
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium text-fg">{fav.name || 'Untitled favorite'}</span>
                  {fav.group ? <span className="text-xs text-fg-subtle">{fav.group}</span> : null}
                </div>
                {fav.group ? <Badge tone="info">{fav.group}</Badge> : null}
              </div>
              <p className="break-words font-mono text-xs text-fg-muted">{fav.tags}</p>
              <span className="font-mono text-[11px] text-fg-subtle">saved {new Date(fav.createdAt).toLocaleString()}</span>
              <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                <Button size="sm" variant="outline" disabled={!canWrite} onClick={() => openEdit(fav)} leadingIcon={<Pencil className="size-3.5" aria-hidden />}>Edit</Button>
                <Button size="sm" variant="danger" disabled={!canWrite || deleteM.isPending} onClick={() => setToDelete(fav)} leadingIcon={<Trash className="size-3.5" aria-hidden />}>Delete</Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editing ? 'Edit favorite' : 'New favorite'} description="Tags are required; name, group and thumbnail are optional." footer={<>
        <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
        <Button onClick={() => void submit()} loading={saving}>{editing ? 'Save changes' : 'Create favorite'}</Button>
      </>}>
        <div className="flex flex-col gap-3">
          {formError ? <p role="alert" className="text-sm text-danger">{formError}</p> : null}
          <Input label="Tags" value={form.tags} onChange={(e) => set({ tags: e.target.value })} placeholder="e.g. touhou hakurei_reimu 1girl" hint="Required. Space-separated tags as stored." />
          <Input label="Name (optional)" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Display name" />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Group (optional)" value={form.group} onChange={(e) => set({ group: e.target.value })} placeholder="e.g. Touhou" />
            <Input label="Thumbnail URL (optional)" value={form.thumbnail} onChange={(e) => set({ thumbnail: e.target.value })} placeholder="https://…" />
          </div>
        </div>
      </Modal>

      <Modal open={toDelete !== null} onClose={() => setToDelete(null)} title="Delete favorite?" description={toDelete ? `“${toDelete.name || toDelete.tags}” will be removed.` : undefined} footer={<>
        <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
        <Button variant="danger" onClick={() => void doDelete()} loading={deleteM.isPending}>Delete</Button>
      </>} />
    </Page>
  );
}
