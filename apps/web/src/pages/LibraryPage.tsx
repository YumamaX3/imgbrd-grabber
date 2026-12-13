import { useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Select } from '../components/Select';
import { Modal } from '../components/Modal';
import { EmptyState } from '../components/EmptyState';
import { SkeletonGrid, SkeletonCard } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useAuthStatus, useCurrentUser, useLibraryDuplicates, useLibraryGallery, useLibraryMissing, useLibraryScan, useLibraryStats } from '../api/queries';
import type { LibraryFileView } from '../api/types';

const PAGE_LIMIT = 60;
type Order = 'mtime' | 'path' | 'size';

function humanSize(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  let v = bytes;
  for (const u of ['KB', 'MB', 'GB', 'TB']) { v /= 1024; if (v < 1024) return `${v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u}`; }
  return `${v.toFixed(2)} TB`;
}
const basename = (p: string): string => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;
const thumbUrl = (path: string, size: 'small' | 'medium'): string => `/api/v1/library/thumb?path=${encodeURIComponent(path)}&size=${size}`;
const fileUrl = (path: string): string => `/api/v1/library/file?path=${encodeURIComponent(path)}`;
const shortHash = (h: string | undefined): string | undefined => (h && h.length > 12 ? `${h.slice(0, 12)}…` : h);
const fmtDate = (ms: number | null | undefined): string | undefined => {
  if (!ms || !Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? undefined : d.toLocaleString();
};
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'Unexpected error.');

/** Stats strip: render whatever fields the live stats shape carries, never invent the rest. */
function StatsStrip({ stats }: { stats: unknown }) {
  const s = (typeof stats === 'object' && stats !== null ? stats : {}) as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const totalFiles = num(s.totalFiles) ?? num(s.total) ?? num(s.count) ?? num(s.live);
  const live = num(s.live);
  const totalBytes = num(s.totalBytes) ?? num(s.bytes);
  const duplicates = num(s.duplicates);
  const deleted = num(s.deleted);
  const byExt: Array<{ ext: string; count?: number; bytes?: number }> = [];
  if (Array.isArray(s.byExt)) {
    for (const row of s.byExt) {
      if (typeof row !== 'object' || row === null) continue;
      const r = row as Record<string, unknown>;
      if (typeof r.ext !== 'string' || !r.ext) continue;
      byExt.push({ ext: r.ext, count: num(r.count) ?? num(r.total), bytes: num(r.bytes) ?? num(r.totalBytes) });
    }
  } else if (typeof s.byExt === 'object' && s.byExt !== null) {
    for (const [ext, v] of Object.entries(s.byExt as Record<string, unknown>)) byExt.push(typeof v === 'number' ? { ext, count: v } : { ext });
  }
  byExt.sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  const cards: Array<{ label: string; value: string }> = [];
  if (totalFiles !== undefined) cards.push({ label: 'Files', value: totalFiles.toLocaleString() });
  if (live !== undefined && live !== totalFiles) cards.push({ label: 'Live', value: live.toLocaleString() });
  if (totalBytes !== undefined) cards.push({ label: 'On disk', value: humanSize(totalBytes) });
  if (duplicates !== undefined) cards.push({ label: 'Duplicate groups', value: duplicates.toLocaleString() });
  if (deleted !== undefined && deleted > 0) cards.push({ label: 'Deleted', value: deleted.toLocaleString() });
  if (cards.length === 0 && byExt.length === 0) return null;
  return (
    <section aria-label="Library statistics" className="mb-5 flex flex-col gap-3">
      {cards.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {cards.map((c) => (
            <div key={c.label} className="rounded-lg border border-border bg-surface px-4 py-3">
              <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{c.label}</p>
              <p className="mt-1 text-xl font-semibold text-fg">{c.value}</p>
            </div>
          ))}
        </div>
      ) : null}
      {byExt.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium uppercase tracking-wide text-fg-subtle">By extension</span>
          {byExt.slice(0, 12).map((r) => (
            <Badge key={r.ext}>{r.ext}{r.count !== undefined ? ` · ${r.count.toLocaleString()}` : ''}{r.bytes !== undefined ? ` · ${humanSize(r.bytes)}` : ''}</Badge>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function SectionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-danger/40 bg-danger-soft px-4 py-3">
      <p className="min-w-0 flex-1 text-sm text-danger">{message}</p>
      <Button size="sm" variant="outline" onClick={onRetry} leadingIcon={<RefreshCw className="size-3.5" aria-hidden="true" />}>Retry</Button>
    </div>
  );
}

function ThumbFallback({ large = false }: { large?: boolean }) {
  return (
    <span className="flex flex-col items-center gap-1.5 px-3 py-2 text-center text-fg-subtle">
      <ImageOff className={large ? 'size-8' : 'size-6'} aria-hidden="true" />
      <span className={large ? 'text-sm' : 'text-xs'}>No thumbnail yet — run a scan to hash this file</span>
    </span>
  );
}

function FileCard({ file, onOpen }: { file: LibraryFileView; onOpen: (f: LibraryFileView) => void }) {
  const [ok, setOk] = useState(true);
  const name = basename(file.path);
  const dims = typeof file.width === 'number' && typeof file.height === 'number' ? `${file.width} × ${file.height}` : undefined;
  const md5 = shortHash(file.md5);
  return (
    <button type="button" onClick={() => onOpen(file)} aria-label={`Open ${name}`} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface text-left transition-colors hover:border-border-strong hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
      <span className="flex aspect-4/3 w-full items-center justify-center overflow-hidden bg-surface-2">
        {ok ? <img src={thumbUrl(file.path, 'small')} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setOk(false)} /> : <ThumbFallback />}
      </span>
      <span className="flex w-full min-w-0 flex-col gap-1 px-3 py-2.5">
        <span className="truncate text-sm font-medium text-fg" title={file.path}>{name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-fg-muted">
          <span>{humanSize(file.size)}</span>
          {dims ? <span>{dims}</span> : null}
          {file.ext ? <Badge>{file.ext}</Badge> : null}
          {md5 ? <span className="font-mono" title={file.md5}>md5 {md5}</span> : null}
        </span>
      </span>
    </button>
  );
}

function FileDetailModal({ file, onClose }: { file: LibraryFileView | null; onClose: () => void }) {
  const [ok, setOk] = useState(true);
  if (!file) return null;
  const name = basename(file.path);
  const rows: Array<[string, string]> = [['Path', file.path], ['Size', humanSize(file.size)]];
  if (typeof file.width === 'number' && typeof file.height === 'number') rows.push(['Dimensions', `${file.width} × ${file.height}`]);
  if (file.ext) rows.push(['Extension', file.ext]);
  if (file.md5) rows.push(['MD5', file.md5]);
  if (file.sha256) rows.push(['SHA-256', file.sha256]);
  if (file.sourceId) rows.push(['Source', file.sourceId]);
  if (file.imageKey) rows.push(['Image key', file.imageKey]);
  const mtime = fmtDate(file.mtime);
  if (mtime) rows.push(['Modified', mtime]);
  const deleted = fmtDate(file.deletedAt);
  if (deleted) rows.push(['Deleted at', deleted]);
  return (
    <Modal open onClose={() => { setOk(true); onClose(); }} title={name} description={file.path} size="lg" footer={(
      <a href={fileUrl(file.path)} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover">
        Open file record <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
    )}>
      <div className="flex flex-col gap-4">
        <div className="flex max-h-[50vh] w-full items-center justify-center overflow-hidden rounded-lg bg-surface-2">
          {ok ? <img src={thumbUrl(file.path, 'medium')} alt={name} className="max-h-[50vh] w-auto max-w-full object-contain" onError={() => setOk(false)} /> : <ThumbFallback large />}
        </div>
        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-medium text-fg-subtle">{k}</dt><dd className="min-w-0 break-all text-fg">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Modal>
  );
}

export function LibraryPage() {
  const toast = useToast();
  const [offset, setOffset] = useState(0);
  const [extInput, setExtInput] = useState('');
  const [ext, setExt] = useState('');
  const [order, setOrder] = useState<Order>('mtime');
  const [selected, setSelected] = useState<LibraryFileView | null>(null);
  const authStatus = useAuthStatus();
  const currentUser = useCurrentUser();
  const isAdmin = !(authStatus.data?.authRequired ?? false) || currentUser.data?.role === 'admin';
  const gallery = useLibraryGallery({ limit: PAGE_LIMIT, offset, ...(ext ? { ext } : {}), order });
  const stats = useLibraryStats();
  const duplicates = useLibraryDuplicates();
  const missing = useLibraryMissing();
  const scan = useLibraryScan();
  const files = gallery.data?.files ?? [];
  const total = gallery.data?.total ?? 0;
  const page = total > 0 ? Math.floor(offset / PAGE_LIMIT) + 1 : 0;
  const pageCount = total > 0 ? Math.ceil(total / PAGE_LIMIT) : 0;
  const dupGroups = duplicates.data ?? [];
  const dupWasted = dupGroups.reduce((s, g) => s + (typeof g.wastedBytes === 'number' ? g.wastedBytes : 0), 0);
  const missingFiles = missing.data ?? [];
  const applyExt = (value: string): void => { setExtInput(value); setExt(value.trim()); setOffset(0); };
  const handleScan = (): void => {
    scan.mutate({}, {
      onSuccess: () => toast.push({ tone: 'success', title: 'Library scan complete', description: 'The gallery, stats, duplicates and missing lists have refreshed.' }),
      onError: (e) => toast.push({ tone: 'error', title: 'Scan failed', description: errMsg(e) }),
    });
  };
  return (
    <Page header={{ title: 'Library', description: 'Every image you have downloaded, indexed locally and searchable offline.', apiDocs: { href: '/api/v1/openapi.json', label: 'Library API' }, actions: (
      <Button variant="primary" size="sm" loading={scan.isPending} disabled={!isAdmin} onClick={handleScan} leadingIcon={<RefreshCw className="size-3.5" aria-hidden="true" />} title={isAdmin ? 'Rescan the downloads root' : 'Rescanning requires an admin account'}>Rescan</Button>
    ) }}>
      {!isAdmin ? <p className="mb-4 text-sm text-fg-muted">You are signed in without admin rights, so rescanning is disabled. Browsing the library is unaffected.</p> : null}
      {stats.isLoading ? (
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-[4.5rem] w-full rounded-lg" />)}
        </div>
      ) : stats.error ? <div className="mb-5"><SectionError message={`Could not load library statistics: ${errMsg(stats.error)}`} onRetry={() => void stats.refetch()} /></div> : <StatsStrip stats={stats.data} />}
      <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:flex-row sm:items-end">
        <div className="w-full sm:max-w-56"><Input label="Extension" placeholder="e.g. jpg" value={extInput} onChange={(e) => applyExt(e.target.value)} /></div>
        <div className="w-full sm:max-w-56">
          <Select label="Order" options={[{ value: 'mtime', label: 'Recently modified' }, { value: 'path', label: 'Path' }, { value: 'size', label: 'Size' }]} value={order} onChange={(e) => { setOrder(e.target.value as Order); setOffset(0); }} />
        </div>
        <p className="text-sm text-fg-muted sm:ml-auto" aria-live="polite">{gallery.isLoading ? 'Loading files…' : `${total.toLocaleString()} file${total === 1 ? '' : 's'}${ext ? ` matching .${ext.replace(/^\./, '')}` : ''}`}</p>
      </div>
      {gallery.isLoading ? <SkeletonGrid items={12} /> : gallery.error ? (
        <EmptyState title="Could not load the library" description={errMsg(gallery.error)} action={<Button size="sm" variant="outline" onClick={() => void gallery.refetch()} leadingIcon={<RefreshCw className="size-3.5" aria-hidden="true" />}>Retry</Button>} />
      ) : files.length === 0 ? (
        <EmptyState title={ext ? 'No files match that extension' : 'The library is empty'} description={ext ? `Nothing indexed ends in .${ext.replace(/^\./, '')}. Try another extension or clear the filter.` : 'Downloaded images land here, deduplicated by md5 and tagged for offline search. Run a rescan once downloads exist.'} action={ext ? <Button size="sm" variant="outline" onClick={() => applyExt('')}>Clear extension filter</Button> : isAdmin ? <Button size="sm" variant="primary" loading={scan.isPending} onClick={handleScan} leadingIcon={<RefreshCw className="size-3.5" aria-hidden="true" />}>Rescan now</Button> : undefined} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {files.map((f, i) => <FileCard key={`${f.path}-${i}`} file={f} onOpen={setSelected} />)}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={offset === 0 || gallery.isFetching} onClick={() => setOffset((o) => Math.max(0, o - PAGE_LIMIT))} leadingIcon={<ChevronLeft className="size-3.5" aria-hidden="true" />}>Previous</Button>
            <span className="text-sm text-fg-muted" aria-live="polite">{total > 0 ? `Page ${page} of ${pageCount} · showing ${offset + 1}–${Math.min(offset + PAGE_LIMIT, total)} of ${total.toLocaleString()}` : 'No pages'}</span>
            <Button size="sm" variant="outline" disabled={offset + PAGE_LIMIT >= total || gallery.isFetching} onClick={() => setOffset((o) => o + PAGE_LIMIT)} trailingIcon={<ChevronRight className="size-3.5" aria-hidden="true" />}>Next</Button>
          </div>
        </>
      )}
      <section aria-label="Duplicates" className="mt-8 flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-lg font-semibold text-fg">Duplicates</h2>
          {dupGroups.length > 0 ? <span className="text-sm text-fg-muted">{dupGroups.length} group{dupGroups.length === 1 ? '' : 's'} · {humanSize(dupWasted)} wasted</span> : null}
        </div>
        {duplicates.isLoading ? <SkeletonCard lines={2} /> : duplicates.error ? <SectionError message={`Could not load duplicates: ${errMsg(duplicates.error)}`} onRetry={() => void duplicates.refetch()} /> : dupGroups.length === 0 ? (
          <EmptyState compact title="No duplicates found" description="No two live files share the same content hash. New duplicates will be grouped here by md5." />
        ) : (
          <ul className="flex flex-col gap-2">
            {dupGroups.map((g, i) => (
              <li key={`${g.md5}-${i}`} className="rounded-lg border border-border bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm text-fg" title={g.md5}>{shortHash(g.md5) ?? g.md5}</span>
                  <Badge tone="warning">{g.count} copies</Badge>
                  <span className="text-sm text-fg-muted">{humanSize(g.wastedBytes)} wasted</span>
                </div>
                {Array.isArray(g.paths) && g.paths.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-0.5">{g.paths.map((p) => <li key={p} className="truncate font-mono text-xs text-fg-muted" title={p}>{p}</li>)}</ul>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Missing files" className="mt-8 flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-lg font-semibold text-fg">Missing files</h2>
          {!missing.isLoading && !missing.error ? <span className="text-sm text-fg-muted">{missingFiles.length} file{missingFiles.length === 1 ? '' : 's'} in the index but not on disk</span> : null}
        </div>
        {missing.isLoading ? <SkeletonCard lines={2} /> : missing.error ? <SectionError message={`Could not load missing files: ${errMsg(missing.error)}`} onRetry={() => void missing.refetch()} /> : missingFiles.length === 0 ? (
          <EmptyState compact title="Nothing missing" description="Every indexed file is present on disk. Vanished files will be listed here after a scan." />
        ) : (
          <ul className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-4 py-3">
            {missingFiles.slice(0, 50).map((f, i) => (
              <li key={`${f.path}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-border/60 py-1.5 last:border-b-0">
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg" title={f.path}>{f.path}</span>
                <span className="text-xs text-fg-muted">{humanSize(f.size)}</span>
                {f.ext ? <Badge>{f.ext}</Badge> : null}
              </li>
            ))}
            {missingFiles.length > 50 ? <li className="pt-1 text-xs text-fg-muted">…and {(missingFiles.length - 50).toLocaleString()} more</li> : null}
          </ul>
        )}
      </section>
      <FileDetailModal file={selected} onClose={() => setSelected(null)} />
    </Page>
  );
}
