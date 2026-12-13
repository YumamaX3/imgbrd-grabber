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

      source.onmessage = (msg: MessageEvent<string>) => {
        let event: BusEvent;
        try {
          event = JSON.parse(msg.data) as BusEvent;
        } catch {
          return;
        }
        publish({ lastEvent: event, lastEventId: event.id });
        invalidateForEvent(qc, event);
      };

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
