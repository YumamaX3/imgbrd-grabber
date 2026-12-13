import { useState } from 'react';
import { Archive, Download, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Table } from '../components/Table';
import { SkeletonTable } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import {
  useAuthStatus,
  useBackups,
  useCreateBackup,
  useCurrentUser,
  useExportConfig,
  useImportConfig,
  useRestoreBackup,
} from '../api/queries';
import type { BackupView } from '../api/types';

function describeError(error: unknown): string {
  return error instanceof ApiError ? `${error.code}: ${error.message}` : 'An unexpected error occurred.';
}

function formatBytes(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i]!;
  }
  return `${value.toFixed(1)} ${unit}`;
}

function backupName(backup: BackupView): string {
  return typeof backup.name === 'string' && backup.name ? backup.name : '(unnamed backup)';
}

export function BackupPage() {
  const toast = useToast();
  const backups = useBackups();
  const authStatus = useAuthStatus();
  const currentUser = useCurrentUser();
  const create = useCreateBackup();
  const restore = useRestoreBackup();
  const exportConfig = useExportConfig();
  const importConfig = useImportConfig();

  const canWrite = !authStatus.data?.authRequired || currentUser.data?.role === 'admin';

  const [pendingRestore, setPendingRestore] = useState<BackupView | null>(null);
  const [importText, setImportText] = useState('');
  const [importOpen, setImportOpen] = useState(false);

  const downloadExport = (): void => {
    exportConfig.mutate(undefined, {
      onSuccess: (data) => {
        const blob = new Blob([JSON.stringify(data.config, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'imgbrd-grabber-config.json';
        link.click();
        URL.revokeObjectURL(url);
        toast.push({ tone: 'success', title: 'Config exported', description: 'imgbrd-grabber-config.json downloaded.' });
      },
      onError: (error) => toast.push({ tone: 'error', title: 'Export failed', description: describeError(error) }),
    });
  };

  const submitImport = (): void => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText) as unknown;
    } catch {
      toast.push({ tone: 'error', title: 'Invalid JSON', description: 'The import payload is not valid JSON.' });
      return;
    }
    importConfig.mutate(parsed, {
      onSuccess: () => {
        setImportOpen(false);
        setImportText('');
        toast.push({ tone: 'success', title: 'Config imported', description: 'Settings were applied from the imported payload.' });
      },
      onError: (error) => toast.push({ tone: 'error', title: 'Import failed', description: describeError(error) }),
    });
  };

  const rows = backups.data ?? [];

  return (
    <Page
      header={{
        title: 'Backup',
        description: 'Point-in-time database backups with one-click restore, plus full configuration export and import. Restoring copies a verified file over the live database and always requires a server restart afterwards.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Backup API' },
        actions: (
          <>
            <Button variant="outline" onClick={() => void backups.refetch()} loading={backups.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>
              Refresh
            </Button>
            <Button onClick={downloadExport} disabled={!canWrite || exportConfig.isPending} leadingIcon={<Download className="size-4" aria-hidden="true" />}>
              Export config
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)} disabled={!canWrite} leadingIcon={<Upload className="size-4" aria-hidden="true" />}>
              Import config
            </Button>
            <Button
              onClick={() =>
                create.mutate(undefined, {
                  onSuccess: () => toast.push({ tone: 'success', title: 'Backup created', description: 'A new point-in-time backup is ready to restore.' }),
                  onError: (error) => toast.push({ tone: 'error', title: 'Backup failed', description: describeError(error) }),
                })
              }
              loading={create.isPending}
              disabled={!canWrite}
              leadingIcon={<Archive className="size-4" aria-hidden="true" />}
            >
              Create backup
            </Button>
          </>
        ),
      }}
    >
      {!canWrite ? (
        <p className="mb-4 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          You are signed in without the admin role, so backups are read-only here. Creating, restoring and
          importing configuration requires an admin account.
        </p>
      ) : null}

      {backups.isLoading ? (
        <SkeletonTable rows={4} cols={4} />
      ) : backups.error ? (
        <EmptyState
          title="Backups could not be loaded"
          description={describeError(backups.error)}
          docsLink={{ href: '/api/v1/openapi.json', label: 'Check the backup contract' }}
        />
      ) : rows.length > 0 ? (
        <Table<BackupView>
          rows={rows}
          rowKey={(b) => backupName(b)}
          columns={[
            {
              key: 'name',
              header: 'Backup',
              render: (b) => <span className="font-mono text-xs text-fg">{backupName(b)}</span>,
            },
            {
              key: 'size',
              header: 'Size',
              align: 'right',
              render: (b) => <span className="text-fg-muted">{formatBytes(b.size)}</span>,
            },
            {
              key: 'created',
              header: 'Created',
              render: (b) => (
                <span className="text-xs text-fg-muted">
                  {typeof b.createdAt === 'string' && b.createdAt ? b.createdAt : '—'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              render: (b) => (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!canWrite || restore.isPending}
                  leadingIcon={<RotateCcw className="size-4" aria-hidden="true" />}
                  onClick={() => setPendingRestore(b)}
                >
                  Restore
                </Button>
              ),
            },
          ]}
        />
      ) : (
        <EmptyState
          title="No backups yet"
          description="Create a backup to capture the current database. Restores always keep a pre-restore safety copy and require a restart."
          docsLink={{ href: '/api/v1/openapi.json', label: 'Backup API reference' }}
        />
      )}

      <Modal
        open={pendingRestore !== null}
        onClose={() => setPendingRestore(null)}
        title="Restore this backup?"
        description="The verified backup file will be copied over the live database, keeping a pre-restore safety copy. The server keeps running on the old handle, so a restart is required afterwards — this page will say so plainly when it succeeds."
        footer={
          <>
            <Button variant="outline" onClick={() => setPendingRestore(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={restore.isPending}
              leadingIcon={<RotateCcw className="size-4" aria-hidden="true" />}
              onClick={() => {
                if (!pendingRestore) return;
                restore.mutate(backupName(pendingRestore), {
                  onSuccess: () => {
                    setPendingRestore(null);
                    toast.push({
                      tone: 'success',
                      title: 'Backup restored — restart required',
                      description: 'Restart the server to run on the restored database.',
                    });
                  },
                  onError: (error) => toast.push({ tone: 'error', title: 'Restore failed', description: describeError(error) }),
                });
              }}
            >
              Restore backup
            </Button>
          </>
        }
      >
        <span className="font-mono text-xs text-fg-muted">{pendingRestore ? backupName(pendingRestore) : ''}</span>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import configuration"
        description="Paste a previously exported configuration JSON. It is applied through the same validated importer the API exposes."
        footer={
          <>
            <Button variant="outline" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitImport} loading={importConfig.isPending} disabled={!importText.trim()}>
              Import config
            </Button>
          </>
        }
      >
        <textarea
          aria-label="Configuration JSON"
          className="min-h-48 w-full rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-fg"
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder='{"settings": …}'
          spellCheck={false}
        />
      </Modal>
    </Page>
  );
}
