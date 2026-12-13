import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { AppSettings, AuthStatus, AuthUser, BusEvent, SourceSummary } from './types';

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
    queryFn: () => api.get<AuthStatus>('/auth/status'),
    staleTime: 30_000,
    retry: 1,
  });
}

export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.authMe,
    queryFn: () => api.get<AuthUser>('/auth/me'),
    staleTime: 60_000,
    retry: false,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => api.get<AppSettings>('/settings'),
    staleTime: 60_000,
  });
}

export function useSources() {
  return useQuery({
    queryKey: queryKeys.sources,
    queryFn: () => api.get<SourceSummary[]>('/sources'),
    staleTime: 60_000,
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
