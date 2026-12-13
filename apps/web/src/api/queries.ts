import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AppSettingsPatch, AuthStatus, AuthUser, BusEvent, SearchRequestBody, SearchResultPage, SettingEntry, SourceSummary } from './types';

export const queryKeys = {
  authStatus: ['auth', 'status'] as const,
  authMe: ['auth', 'me'] as const,
  settings: ['settings'] as const,
  sources: ['sources'] as const,
  events: ['events'] as const,
};

export function useAuthStatus() {
  return useQuery({
    queryKey: queryKeys.authStatus,
    // GET /auth/status mirrors { setupNeeded, authRequired, oidcEnabled }.
    // Querying the full AuthStatus type is the honest contract; no select
    // projection is needed, but the field names must not be reinvented.
    queryFn: () => api.get<AuthStatus>('/auth/status'),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.authMe,
    // GET /auth/me returns { user: AuthUser | null }; null means signed out
    // (and, when auth is required, the request 401s into an error state).
    // Both resolve to null here so consumers never see a throwing shape.
    queryFn: async () => {
      try {
        const envelope = await api.get<{ user: AuthUser | null }>('/auth/me');
        return envelope.user;
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    // GET /settings returns { settings: SettingEntry[] }; the hook exposes the
    // descriptor list directly (key/value/description/updatedAt), never a map.
    queryFn: async () => {
      const envelope = await api.get<{ settings: SettingEntry[] }>('/settings');
      return envelope.settings;
    },
    staleTime: 60_000,
  });
}

/** Persist a sparse settings patch through the mounted PATCH /settings route.
 * The caller invalidates the settings query on success (it owns the feedback). */
export function useSettingsSave() {
  return useMutation({
    mutationFn: (patch: AppSettingsPatch) => api.patch<unknown>('/settings', patch),
  });
}

export function useSources() {
  return useQuery({
    queryKey: queryKeys.sources,
    queryFn: async () => {
      // The sources endpoint returns an envelope { sources: [...] }; unwrap it
      // here so every consumer receives the array this hook advertises. Any
      // non-envelope 200 body (error object, bare array, older server build)
      // degrades to [] instead of throwing on `.map` — Overview and friends
      // must render an honest empty state, never crash.
      const envelope = await api.get<{ sources?: unknown }>('/sources');
      const list = envelope && Array.isArray(envelope.sources) ? envelope.sources : [];
      return list
        .filter((s): s is { id: string; name: string; enabled: boolean } =>
          typeof s === 'object' && s !== null && typeof (s as { id?: unknown }).id === 'string')
        .map((s) => ({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id, enabled: s.enabled === true }));
    },
    staleTime: 60_000,
  });
}



/** Run one search page against the real multi-source engine (POST /search). */
export function useSearch() {
  return useMutation({
    mutationFn: (body: SearchRequestBody) => api.post<SearchResultPage>('/search', body),
  });
}
/**
 * Event name -> query keys that event makes stale.
 * Mirrors @grabber/shared's EventName union; unknown names fall back to a
 * full invalidation so a new server event is never silently ignored.
 */
const EVENT_INVALIDATION: Record<string, readonly (readonly string[])[]> = {
  'job.created': [['downloads']],
  'job.updated': [['downloads']],
  'job.progress': [['downloads']],
  'job.completed': [['downloads'], ['library']],
  'job.failed': [['downloads']],
  'monitor.run': [['monitors']],
  'search.progress': [['search']],
  'source.health': [queryKeys.sources],
  notification: [['notifications']],
  'library.updated': [['library']],
  'automation.run': [['automations']],
  'system.log': [['logs']],
};

function invalidateForEvent(qc: QueryClient, event: BusEvent): void {
  const keys = EVENT_INVALIDATION[event.name];
  if (!keys) {
    void qc.invalidateQueries();
    return;
  }
  for (const key of keys) void qc.invalidateQueries({ queryKey: key });
}

export interface EventStreamState {
  connected: boolean;
  lastEventId: number | null;
  lastEvent: BusEvent | null;
}

/**
 * Live event subscription over SSE with exponential-backoff reconnect.
 * The native EventSource already reconnects, but a proxy/restart can end it
 * permanently, so a closed stream is reopened with backoff, resuming after
 * the last seen id (?since=) so no event is lost across the gap.
 */
/** Every named SSE event the server can write (`event: <name>` frames never
 * fire `onmessage` — each name needs its own listener). Mirrors the shared
 * EventName union; `message` covers unnamed frames defensively. */
const SSE_EVENT_NAMES = [
  'message',
  'job.created',
  'job.updated',
  'job.progress',
  'job.completed',
  'job.failed',
  'monitor.run',
  'search.progress',
  'source.health',
  'notification',
  'library.updated',
  'automation.run',
  'system.log',
] as const;

export function useEventStream(onState?: (s: EventStreamState) => void): EventStreamState {
  const qc = useQueryClient();
  const stateRef = useRef<EventStreamState>({ connected: false, lastEventId: null, lastEvent: null });
  const attemptRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let source: EventSource | null = null;

    const publish = (patch: Partial<EventStreamState>): void => {
      stateRef.current = { ...stateRef.current, ...patch };
      onState?.(stateRef.current);
    };

    const connect = (): void => {
      if (disposed) return;
      const lastId = stateRef.current.lastEventId;
      const url = lastId === null ? '/api/v1/events' : `/api/v1/events?since=${lastId}`;
      source = new EventSource(url);

      source.onopen = () => {
        attemptRef.current = 0;
        publish({ connected: true });
      };
      const handleEvent = (msg: MessageEvent<string>): void => {
        let data: unknown;
        try {
          data = JSON.parse(msg.data) as unknown;
        } catch {
          return;
        }
        // The server writes data: JSON.stringify(event.data) only — the
        // envelope (id/name/at) rides the frame itself (lastEventId/type),
        // never the payload. Wrap it so consumers always see a BusEvent.
        const event: BusEvent = {
          id: msg.lastEventId ? Number(msg.lastEventId) : (stateRef.current.lastEventId ?? 0) + 1,
          name: msg.type === 'message' ? 'system.log' : msg.type,
          at: new Date().toISOString(),
          data,
        };
        publish({ lastEvent: event, lastEventId: event.id });
        invalidateForEvent(qc, event);
      };
      for (const name of SSE_EVENT_NAMES) source.addEventListener(name, handleEvent);

      source.onerror = () => {
        publish({ connected: false });
        source?.close();
        source = null;
        if (disposed) return;
        const attempt = attemptRef.current++;
        const delay = Math.min(30_000, 1000 * 2 ** attempt);
        timerRef.current = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      source?.close();
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [qc, onState]);

  return stateRef.current;
}

// ---- Library ---------------------------------------------------------------
export interface LibraryGalleryParams {
  limit?: number;
  offset?: number;
  sourceId?: string;
  ext?: string;
  minWidth?: number;
  minHeight?: number;
  order?: 'path' | 'mtime' | 'size';
}

export interface LibraryGalleryPage {
  files: import('./types').LibraryFileView[];
  total: number;
  limit: number;
  offset: number;
}

export function useLibraryGallery(params: LibraryGalleryParams) {
  return useQuery({
    queryKey: ['library', 'gallery', params] as const,
    queryFn: () =>
      api.get<LibraryGalleryPage>('/library', {
        query: {
          limit: params.limit,
          offset: params.offset,
          sourceId: params.sourceId,
          ext: params.ext,
          minWidth: params.minWidth,
          minHeight: params.minHeight,
          order: params.order,
        },
      }),
    staleTime: 30_000,
  });
}

export function useLibraryStats() {
  return useQuery({
    queryKey: ['library', 'stats'] as const,
    queryFn: async () => (await api.get<{ stats: import('./types').LibraryStats }>('/library/stats')).stats,
    staleTime: 30_000,
  });
}

export function useLibraryDuplicates() {
  return useQuery({
    queryKey: ['library', 'duplicates'] as const,
    queryFn: async () =>
      (await api.get<{ groups: import('./types').DuplicateGroupView[]; wastedBytes: number }>('/library/duplicates')).groups,
    staleTime: 30_000,
  });
}

export function useLibraryMissing() {
  return useQuery({
    queryKey: ['library', 'missing'] as const,
    queryFn: async () =>
      (await api.get<{ files: import('./types').LibraryFileView[] }>('/library/missing')).files,
    staleTime: 30_000,
  });
}

export function useLibraryScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body?: { roots?: string[]; markMissingDeleted?: boolean }) =>
      api.post<unknown>('/library/scan', body ?? {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['library'] }),
  });
}

// ---- Monitors --------------------------------------------------------------
const MONITORS_KEY = ['monitors'] as const;

export function useMonitors() {
  return useQuery({
    queryKey: MONITORS_KEY,
    queryFn: async () => (await api.get<{ monitors: import('./types').MonitorView[] }>('/monitors')).monitors,
    staleTime: 30_000,
  });
}

export function useCreateMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import('./types').MonitorFields) =>
      api.post<{ monitor: import('./types').MonitorView }>('/monitors', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: MONITORS_KEY }),
  });
}

export function usePatchMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { id: string; body: Partial<import('./types').MonitorFields> & { enabled?: boolean } }) =>
      api.patch<{ monitor: import('./types').MonitorView }>(`/monitors/${args.id}`, args.body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: MONITORS_KEY }),
  });
}

export function useDeleteMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<{ deleted: boolean }>(`/monitors/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: MONITORS_KEY }),
  });
}

export function useRunMonitor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<{ outcome: unknown }>(`/monitors/${id}/run`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: MONITORS_KEY }),
  });
}

export function useMonitorRuns(id?: string) {
  return useQuery({
    queryKey: ['monitors', 'runs', id ?? 'all'] as const,
    queryFn: async () =>
      (await api.get<{ runs: import('./types').MonitorRunView[] }>(id ? `/monitors/${id}/runs` : '/runs')).runs,
    staleTime: 15_000,
  });
}

// ---- Favorites ---------------------------------------------------------------
const FAVORITES_KEY = ['favorites'] as const;

export function useFavorites() {
  return useQuery({
    queryKey: FAVORITES_KEY,
    queryFn: async () => (await api.get<{ favorites: import('./types').FavoriteView[] }>('/favorites')).favorites,
    staleTime: 30_000,
  });
}

export function useCreateFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import('./types').FavoriteFields) =>
      api.post<{ favorite: import('./types').FavoriteView }>('/favorites', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: FAVORITES_KEY }),
  });
}

export function usePatchFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { id: number; body: Partial<import('./types').FavoriteFields> }) =>
      api.patch<{ favorite: import('./types').FavoriteView }>(`/favorites/${args.id}`, args.body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: FAVORITES_KEY }),
  });
}

export function useDeleteFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<{ deleted: boolean }>(`/favorites/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: FAVORITES_KEY }),
  });
}

// ---- Saved searches ----------------------------------------------------------
const SAVED_KEY = ['saved-searches'] as const;

export function useSavedSearches() {
  return useQuery({
    queryKey: SAVED_KEY,
    queryFn: async () =>
      (await api.get<{ savedSearches: import('./types').SavedSearchView[] }>('/saved-searches')).savedSearches,
    staleTime: 30_000,
  });
}

export function useCreateSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import('./types').SavedSearchFields) =>
      api.post<{ savedSearch: import('./types').SavedSearchView }>('/saved-searches', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: SAVED_KEY }),
  });
}

export function useDeleteSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<{ deleted: boolean }>(`/saved-searches/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: SAVED_KEY }),
  });
}

// ---- Automations -------------------------------------------------------------
const AUTOMATIONS_KEY = ['automations'] as const;

export function useAutomations() {
  return useQuery({
    queryKey: AUTOMATIONS_KEY,
    queryFn: async () =>
      (await api.get<{ automations: import('./types').AutomationView[] }>('/automations')).automations,
    staleTime: 30_000,
  });
}

export function useCreateAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import('./types').AutomationFields) =>
      api.post<{ automation: import('./types').AutomationView }>('/automations', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: AUTOMATIONS_KEY }),
  });
}

export function usePatchAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { id: number; body: Partial<import('./types').AutomationFields> }) =>
      api.patch<{ automation: import('./types').AutomationView }>(`/automations/${args.id}`, args.body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: AUTOMATIONS_KEY }),
  });
}

export function useDeleteAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<{ deleted: boolean }>(`/automations/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: AUTOMATIONS_KEY }),
  });
}

export function useRunAutomation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.post<{ execution: unknown }>(`/automations/${id}/run`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: AUTOMATIONS_KEY }),
  });
}

export function useAutomationRuns(id: number | null) {
  return useQuery({
    queryKey: ['automations', 'runs', id] as const,
    enabled: id !== null,
    queryFn: async () =>
      (await api.get<{ runs: unknown[] }>(`/automations/${id}/runs`)).runs as Array<Record<string, unknown>>,
    staleTime: 15_000,
  });
}

// ---- Analytics -----------------------------------------------------------------
export function useAnalyticsOverview() {
  return useQuery({
    queryKey: ['analytics', 'overview'] as const,
    queryFn: () => api.get<import('./types').AnalyticsOverview>('/analytics/overview'),
    staleTime: 30_000,
  });
}

export function useDownloadsByDay(days: number) {
  return useQuery({
    queryKey: ['analytics', 'by-day', days] as const,
    queryFn: async () => (await api.get<{ days: import('./types').DayCount[] }>('/analytics/downloads-by-day', { query: { days } })).days,
    staleTime: 30_000,
  });
}

export function useDownloadsBySource() {
  return useQuery({
    queryKey: ['analytics', 'by-source'] as const,
    queryFn: async () =>
      (await api.get<{ sources: import('./types').SourceCount[] }>('/analytics/downloads-by-source')).sources,
    staleTime: 30_000,
  });
}

export function useMonitorRunStats() {
  return useQuery({
    queryKey: ['analytics', 'monitor-runs'] as const,
    queryFn: async () =>
      (await api.get<{ monitors: import('./types').MonitorRunRow[] }>('/analytics/monitor-runs')).monitors,
    staleTime: 30_000,
  });
}

export function useSourceHealth() {
  return useQuery({
    queryKey: ['analytics', 'source-health'] as const,
    queryFn: async () =>
      (await api.get<{ sources: import('./types').SourceHealthRow[] }>('/analytics/source-health')).sources,
    staleTime: 30_000,
  });
}

export function useStorageByExt() {
  return useQuery({
    queryKey: ['analytics', 'storage-by-ext'] as const,
    queryFn: async () =>
      (await api.get<{ extensions: import('./types').StorageByExtRow[] }>('/analytics/storage-by-ext')).extensions,
    staleTime: 30_000,
  });
}

// ---- Network -------------------------------------------------------------------
export function useProxy() {
  return useQuery({
    queryKey: ['network', 'proxy'] as const,
    queryFn: async () => (await api.get<{ proxy: import('./types').ProxyView['proxy']; userAgent: string; ssrf: import('./types').ProxyView['ssrf'] }>('/network/proxy')),
    staleTime: 60_000,
  });
}

export function useTestProxy() {
  return useMutation({
    mutationFn: (body: { proxyUrl: string; targetUrl?: string }) =>
      api.post<import('./types').ProxyTestResult>('/network/proxy/test', body),
  });
}

export function useTestSource() {
  return useMutation({
    mutationFn: (body: { baseUrl: string }) =>
      api.post<{ result: Record<string, unknown> }>('/network/source/test', body),
  });
}

// ---- Notifications ---------------------------------------------------------------
const NOTIFICATIONS_KEY = ['notifications'] as const;

export function useNotifications() {
  return useQuery({
    queryKey: NOTIFICATIONS_KEY,
    queryFn: async () =>
      (await api.get<{ notifications: import('./types').NotificationView[] }>('/notifications')).notifications,
    staleTime: 30_000,
  });
}

export function useCreateNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: import('./types').NotificationFields) =>
      api.post<{ notification: import('./types').NotificationView }>('/notifications', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
  });
}

export function useDeleteNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete<{ deleted: boolean }>(`/notifications/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
  });
}

export function useTestNotification() {
  return useMutation({
    mutationFn: (id: number) => api.post<{ result: unknown }>(`/notifications/${id}/test`, {}),
  });
}

// ---- Backup ------------------------------------------------------------------------
const BACKUPS_KEY = ['backup'] as const;

export function useBackups() {
  return useQuery({
    queryKey: BACKUPS_KEY,
    queryFn: async () => (await api.get<{ backups: import('./types').BackupView[] }>('/backup')).backups,
    staleTime: 30_000,
  });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ backup: import('./types').BackupView }>('/backup', {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: BACKUPS_KEY }),
  });
}

export function useRestoreBackup() {
  return useMutation({
    mutationFn: (name: string) =>
      api.post<{ restored: boolean; restartRequired: boolean; safetyBackupPath: string }>('/backup/restore', { name }),
  });
}

export function useExportConfig() {
  return useMutation({
    mutationFn: () => api.get<{ config: Record<string, unknown> }>('/backup/export-config'),
  });
}

export function useImportConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) => api.post<{ result: unknown }>('/backup/import-config', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: BACKUPS_KEY }),
  });
}
