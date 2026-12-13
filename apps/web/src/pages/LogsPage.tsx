import { useCallback, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { useEventStream, type EventStreamState } from '../api/queries';
import type { BusEvent } from '../api/types';

interface CapturedEvent { id: number; name: string; at: string; }

const MAX_EVENTS = 100;

/**
 * Live-events page. Honest bound: the API exposes no log-stream endpoint
 * and server log files are not streamed, so this page captures only real
 * BusEvents from the SSE stream while it is mounted — nothing is fabricated
 * and the capture clears on unmount.
 */
export function LogsPage() {
  const [events, setEvents] = useState<CapturedEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [lastEventId, setLastEventId] = useState<number | null>(null);
  const seenRef = useRef(0);

  const onState = useCallback((s: EventStreamState) => {
    setConnected(s.connected);
    setLastEventId(s.lastEventId);
    const ev: BusEvent | null = s.lastEvent;
    if (ev && ev.id !== seenRef.current) {
      seenRef.current = ev.id;
      setEvents((prev) => [{ id: ev.id, name: ev.name, at: ev.at }, ...prev].slice(0, MAX_EVENTS));
    }
  }, []);

  useEventStream(onState);

  return (
    <Page header={{ title: 'Logs', description: 'Live event stream status and the events captured while this page is open. Server log files are not streamed by the API; live events appear here.', apiDocs: { href: '/api/v1/openapi.json', label: 'Events API' }, actions: (<Button variant="outline" size="sm" disabled={events.length === 0} onClick={() => { setEvents([]); seenRef.current = 0; }} leadingIcon={<Trash2 className="size-3.5" aria-hidden="true" />}>Clear captured</Button>) }}>
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3">
        <Badge tone={connected ? 'success' : 'danger'} dot>{connected ? 'Event stream connected' : 'Event stream disconnected'}</Badge>
        <span className="text-xs text-fg-muted">Last event id: <span className="font-mono">{lastEventId ?? '—'}</span></span>
        <span className="text-xs text-fg-muted">Captured this visit: <span className="font-mono">{events.length}</span> / {MAX_EVENTS}</span>
        <span className="text-xs text-fg-subtle">(stream: <span className="font-mono">GET /events</span> over SSE)</span>
      </div>
      <p className="mb-4 rounded-md border border-border bg-surface px-3 py-2 text-xs text-fg-muted" role="note">
        Honest bound: there is <span className="font-medium text-fg">no log-stream endpoint</span> on this server and server log files are not streamed by the API. Live BusEvents appear here as they arrive; nothing is persisted, nothing is fabricated, and this capture clears when you leave the page.
      </p>
      {events.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-surface/50 px-6 py-16 text-center">
          <p className="font-medium text-fg">No live events captured yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-fg-muted">Events pushed over the SSE stream (jobs, monitors, search progress, source health…) will appear here with their name and time while this page stays open.</p>
        </div>
      ) : (
        <ol className="flex flex-col gap-1" aria-label="Captured live events, newest first">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 rounded-md border border-border bg-surface px-3 py-2">
              <span className="font-mono text-xs text-fg-subtle">#{e.id}</span>
              <span className="font-mono text-sm text-fg">{e.name}</span>
              <span className="ml-auto text-xs text-fg-muted">{e.at}</span>
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}
