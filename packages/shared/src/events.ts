/** In-process event bus feeding SSE clients and internal subscribers. */
export type EventName =
  | 'job.created' | 'job.updated' | 'job.progress' | 'job.completed' | 'job.failed'
  | 'monitor.run' | 'search.progress' | 'source.health' | 'notification'
  | 'library.updated' | 'automation.run' | 'system.log';

export interface BusEvent<T = unknown> {
  id: number;
  name: EventName;
  at: string;
  data: T;
}

type Listener = (e: BusEvent) => void;

export class EventBus {
  private seq = 0;
  private listeners = new Set<Listener>();
  private ring: BusEvent[] = [];
  private readonly ringSize: number;

  constructor(ringSize = 500) {
    this.ringSize = ringSize;
  }

  emit<T>(name: EventName, data: T): BusEvent<T> {
    const e: BusEvent<T> = { id: ++this.seq, name, at: new Date().toISOString(), data };
    this.ring.push(e as BusEvent);
    if (this.ring.length > this.ringSize) this.ring.shift();
    for (const l of this.listeners) {
      try {
        l(e as BusEvent);
      } catch {
        /* a broken listener never breaks the emitter */
      }
    }
    return e;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Replay buffered events after `lastId` (SSE reconnect support). */
  since(lastId: number): BusEvent[] {
    return this.ring.filter((e) => e.id > lastId);
  }

  get lastId(): number {
    return this.seq;
  }
}
