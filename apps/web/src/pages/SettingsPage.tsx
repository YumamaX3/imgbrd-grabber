import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Save } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { SkeletonCard } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ApiError } from '../api/client';
import { useSettings, useSettingsSave, queryKeys } from '../api/queries';
import { useToast } from '../components/Toast';
import { useTheme } from '../lib/useTheme';
import { Select } from '../components/Select';

export function SettingsPage() {
  const settings = useSettings();
  const save = useSettingsSave();
  const qc = useQueryClient();
  const toast = useToast();
  const theme = useTheme();
  const [filter, setFilter] = useState('');

  const entries = useMemo(() => {
    const list = settings.data ?? [];
    return list
      .filter((entry) => entry.key.toLowerCase().includes(filter.toLowerCase()))
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [settings.data, filter]);

  const persist = async (): Promise<void> => {
    // Persist every registry value the API reported, as a sparse patch.
    // Only entries the descriptor list exposes are sent; unknown keys would
    // be rejected by the server's registry validation.
    const patch: Record<string, unknown> = {};
    for (const entry of settings.data ?? []) patch[entry.key] = entry.value;
    try {
      await save.mutateAsync(patch);
      await qc.invalidateQueries({ queryKey: queryKeys.settings });
      toast.push({ tone: 'success', title: 'Settings saved', description: 'Registry values were persisted.' });
    } catch (err) {
      toast.push({
        tone: 'error',
        title: 'Settings not saved',
        description: err instanceof ApiError ? `${err.code}: ${err.message}` : 'An unexpected error occurred.',
      });
    }
  };

  return (
    <Page
      header={{
        title: 'Settings',
        description: 'Server configuration as reported by the settings API. Changes save through PATCH /settings.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Settings API' },
        actions: (
          <Button variant="outline" onClick={() => void settings.refetch()} loading={settings.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>
            Refresh
          </Button>
        ),
      }}
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-fg">Appearance</h2>
          <Select
            label="Theme"
            value={theme.mode}
            onChange={(e) => theme.setMode(e.target.value as 'light' | 'dark' | 'system')}
            options={[
              { value: 'system', label: 'Follow system' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            hint="Persisted to this browser and honoring your OS preference by default."
          />
          <div className="flex items-center justify-between text-sm">
            <span className="text-fg-muted">Currently rendering</span>
            <Badge tone="accent">{theme.resolved}</Badge>
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-fg">Server configuration</h2>
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter keys…"
              aria-label="Filter settings by key"
              className="h-8 w-40 rounded-md border border-border bg-surface-2 px-2 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none"
            />
          </div>

          {settings.isLoading ? (
            <SkeletonCard lines={5} />
          ) : settings.error ? (
            <EmptyState
              compact
              title="Settings unavailable"
              description={
                settings.error instanceof ApiError
                  ? `${settings.error.code}: ${settings.error.message}`
                  : 'An unexpected error occurred.'
              }
              docsLink={{ href: '/api/v1/openapi.json', label: 'Settings API reference' }}
            />
          ) : entries.length === 0 ? (
            <EmptyState compact title="No settings yet" description="The settings API returned no keys matching this filter." />
          ) : (
            <dl className="divide-y divide-border rounded-md border border-border">
              {entries.map((entry) => (
                <div key={entry.key} className="flex items-start justify-between gap-4 px-3 py-2 text-sm">
                  <dt className="flex flex-col">
                    <span className="font-mono text-xs text-fg-muted">{entry.key}</span>
                    {entry.description ? <span className="text-xs text-fg-subtle">{entry.description}</span> : null}
                  </dt>
                  <dd className="max-w-[60%] truncate text-right font-mono text-xs text-fg" title={JSON.stringify(entry.value)}>
                    {entry.value === null || entry.value === undefined
                      ? '—'
                      : typeof entry.value === 'object'
                        ? JSON.stringify(entry.value)
                        : String(entry.value)}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          <div className="mt-auto flex justify-end pt-2">
            <Button
              variant="primary"
              leadingIcon={<Save className="size-4" aria-hidden="true" />}
              onClick={() => void persist()}
              loading={save.isPending}
            >
              Save changes
            </Button>
          </div>
        </section>
      </div>
    </Page>
  );
}
