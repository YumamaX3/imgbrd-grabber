import { useState } from 'react';
import { Bell, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Select } from '../components/Select';
import { Checkbox } from '../components/Checkbox';
import { Modal } from '../components/Modal';
import { Table } from '../components/Table';
import { SkeletonTable } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import {
  useAuthStatus,
  useCreateNotification,
  useCurrentUser,
  useDeleteNotification,
  useNotifications,
  useTestNotification,
} from '../api/queries';
import type { NotificationFields, NotificationView } from '../api/types';

const CHANNELS: Array<{ value: NotificationFields['channel']; label: string }> = [
  { value: 'webhook', label: 'Webhook' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'discord', label: 'Discord' },
  { value: 'ntfy', label: 'ntfy' },
  { value: 'gotify', label: 'Gotify' },
];

/** Config keys the create form offers per channel; values stay server-side
 * and reads return only a redacted summary, never the secrets. */
const CHANNEL_CONFIG_KEYS: Record<NotificationFields['channel'], string[]> = {
  webhook: ['url'],
  telegram: ['botToken', 'chatId'],
  discord: ['webhookUrl'],
  ntfy: ['server', 'topic'],
  gotify: ['server', 'token'],
};

function describeError(error: unknown): string {
  return error instanceof ApiError
    ? `${error.code}: ${error.message}`
    : 'An unexpected error occurred.';
}

export function NotificationsPage() {
  const toast = useToast();
  const notifications = useNotifications();
  const authStatus = useAuthStatus();
  const currentUser = useCurrentUser();
  const create = useCreateNotification();
  const remove = useDeleteNotification();
  const test = useTestNotification();

  const canWrite = !authStatus.data?.authRequired || currentUser.data?.role === 'admin';

  const [formOpen, setFormOpen] = useState(false);
  const [channel, setChannel] = useState<NotificationFields['channel']>('webhook');
  const [name, setName] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [configValues, setConfigValues] = useState<Record<string, string>>({});
  const [pendingDelete, setPendingDelete] = useState<NotificationView | null>(null);

  const openCreate = (): void => {
    setChannel('webhook');
    setName('');
    setEnabled(true);
    setConfigValues({});
    setFormOpen(true);
  };

  const submitCreate = (): void => {
    const config: Record<string, unknown> = {};
    for (const key of CHANNEL_CONFIG_KEYS[channel]) {
      const value = configValues[key]?.trim();
      if (value) config[key] = value;
    }
    create.mutate(
      { channel, name: name.trim(), enabled, config },
      {
        onSuccess: () => {
          setFormOpen(false);
          toast.push({ tone: 'success', title: 'Notification channel created', description: name.trim() });
        },
        onError: (error) => toast.push({ tone: 'error', title: 'Could not create channel', description: describeError(error) }),
      },
    );
  };

  const rows = notifications.data ?? [];

  return (
    <Page
      header={{
        title: 'Notifications',
        description: 'Alert channels for monitor runs, automation outcomes and download failures. Secrets are stored server-side; this page only ever shows a redacted summary.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Notifications API' },
        actions: (
          <>
            <Button variant="outline" onClick={() => void notifications.refetch()} loading={notifications.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>
              Refresh
            </Button>
            <Button onClick={openCreate} disabled={!canWrite} leadingIcon={<Plus className="size-4" aria-hidden="true" />}>
              New channel
            </Button>
          </>
        ),
      }}
    >
      {!canWrite ? (
        <p className="mb-4 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm text-fg-muted">
          You are signed in without the admin role, so channels are read-only here. Creating, testing and deleting
          channels requires an admin account.
        </p>
      ) : null}

      {notifications.isLoading ? (
        <SkeletonTable rows={4} cols={4} />
      ) : notifications.error ? (
        <EmptyState
          title="Notifications could not be loaded"
          description={describeError(notifications.error)}
          docsLink={{ href: '/api/v1/openapi.json', label: 'Check the notifications contract' }}
        />
      ) : rows.length > 0 ? (
        <Table<NotificationView>
          rows={rows}
          rowKey={(n) => n.id}
          columns={[
            {
              key: 'name',
              header: 'Channel',
              render: (n) => (
                <div className="flex flex-col">
                  <span className="font-medium text-fg">{n.name}</span>
                  <span className="text-xs text-fg-subtle">{n.channel}</span>
                </div>
              ),
            },
            {
              key: 'state',
              header: 'State',
              render: (n) => (
                <Badge tone={n.enabled ? 'success' : 'neutral'} dot>
                  {n.enabled ? 'enabled' : 'disabled'}
                </Badge>
              ),
            },
            {
              key: 'config',
              header: 'Config (redacted)',
              render: (n) => (
                <span className="font-mono text-xs text-fg-muted">
                  {Object.keys(n.configSummary ?? {}).length > 0
                    ? Object.entries(n.configSummary)
                        .map(([key, value]) => `${key}=${String(value)}`)
                        .join(' · ')
                    : '—'}
                </span>
              ),
            },
            {
              key: 'events',
              header: 'Events',
              render: (n) => (
                <span className="text-xs text-fg-muted">{n.events.length > 0 ? n.events.join(', ') : 'all'}</span>
              ),
            },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              render: (n) => (
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!canWrite || test.isPending}
                    leadingIcon={<Send className="size-4" aria-hidden="true" />}
                    onClick={() =>
                      test.mutate(n.id, {
                        onSuccess: () => toast.push({ tone: 'success', title: 'Test notification sent', description: n.name }),
                        onError: (error) => toast.push({ tone: 'error', title: 'Test failed', description: describeError(error) }),
                      })
                    }
                  >
                    Test
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!canWrite || remove.isPending}
                    leadingIcon={<Trash2 className="size-4" aria-hidden="true" />}
                    onClick={() => setPendingDelete(n)}
                  >
                    Delete
                  </Button>
                </div>
              ),
            },
          ]}
        />
      ) : (
        <EmptyState
          title="No notification channels"
          description="Add a webhook, Telegram, Discord, ntfy or Gotify channel and monitor or automation alerts will dispatch through it."
          docsLink={{ href: '/api/v1/openapi.json', label: 'Notifications API reference' }}
        />
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title="New notification channel"
        description="Credentials are stored server-side and never echoed back."
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitCreate} loading={create.isPending} disabled={!name.trim()}>
              Create channel
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Select
            label="Channel type"
            options={CHANNELS}
            value={channel}
            onChange={(e) => setChannel(e.target.value as NotificationFields['channel'])}
          />
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ops webhook" />
          {CHANNEL_CONFIG_KEYS[channel].map((key) => (
            <Input
              key={key}
              label={key}
              type={key.toLowerCase().includes('token') || key.toLowerCase().includes('url') ? 'password' : 'text'}
              value={configValues[key] ?? ''}
              onChange={(e) => setConfigValues((prev) => ({ ...prev, [key]: e.target.value }))}
              autoComplete="off"
            />
          ))}
          <Checkbox label="Enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        </div>
      </Modal>

      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title="Delete notification channel?"
        description={pendingDelete ? `“${pendingDelete.name}” will stop receiving alerts immediately. This cannot be undone.` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              Keep
            </Button>
            <Button
              variant="danger"
              loading={remove.isPending}
              leadingIcon={<Bell className="size-4" aria-hidden="true" />}
              onClick={() => {
                if (!pendingDelete) return;
                remove.mutate(pendingDelete.id, {
                  onSuccess: () => {
                    toast.push({ tone: 'success', title: 'Channel deleted', description: pendingDelete.name });
                    setPendingDelete(null);
                  },
                  onError: (error) => toast.push({ tone: 'error', title: 'Delete failed', description: describeError(error) }),
                });
              }}
            >
              Delete channel
            </Button>
          </>
        }
      >
        <span />
      </Modal>
    </Page>
  );
}
