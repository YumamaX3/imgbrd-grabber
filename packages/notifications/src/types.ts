/**
 * The notification event vocabulary. Every event an incident in the
 * pipeline can raise is one of these seven shapes; channels only ever
 * receive the human-readable title/message rendered from these helpers.
 *
 * `detail` is free-form context an incident carries (counts, paths,
 * messages). It is rendered into the message body — never credentials:
 * the dispatcher redacts credential-shaped keys before any channel sees
 * the event.
 */

export type NotificationEventType =
  | 'monitor.newResults'
  | 'download.batchCompleted'
  | 'download.failed'
  | 'source.failure'
  | 'auth.expired'
  | 'disk.low'
  | 'task.result';

export interface EventBase {
  /** ISO timestamp; the dispatcher stamps one when the emitter omits it. */
  readonly at?: string;
  /** Free-form context rendered after the message. */
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface MonitorNewResultsEvent extends EventBase {
  readonly type: 'monitor.newResults';
  readonly sourceId: string;
  readonly sourceName?: string;
  readonly count: number;
}

export interface DownloadBatchCompletedEvent extends EventBase {
  readonly type: 'download.batchCompleted';
  readonly jobId?: string;
  readonly downloaded: number;
  readonly failed: number;
  readonly total?: number;
}

export interface DownloadFailedEvent extends EventBase {
  readonly type: 'download.failed';
  readonly jobId?: string;
  readonly message: string;
}

export interface SourceFailureEvent extends EventBase {
  readonly type: 'source.failure';
  readonly sourceId: string;
  readonly sourceName?: string;
  readonly message: string;
}

export interface AuthExpiredEvent extends EventBase {
  readonly type: 'auth.expired';
  readonly sourceId?: string;
  readonly sourceName?: string;
  readonly message?: string;
}

export interface DiskLowEvent extends EventBase {
  readonly type: 'disk.low';
  readonly path?: string;
  readonly freeBytes?: number;
  readonly totalBytes?: number;
  readonly message?: string;
}

export interface TaskResultEvent extends EventBase {
  readonly type: 'task.result';
  readonly taskId?: string;
  readonly status: 'succeeded' | 'failed' | 'cancelled';
  readonly message?: string;
}

export type NotificationEvent =
  | MonitorNewResultsEvent
  | DownloadBatchCompletedEvent
  | DownloadFailedEvent
  | SourceFailureEvent
  | AuthExpiredEvent
  | DiskLowEvent
  | TaskResultEvent;

export const NOTIFICATION_EVENT_TYPES: readonly NotificationEventType[] = [
  'monitor.newResults',
  'download.batchCompleted',
  'download.failed',
  'source.failure',
  'auth.expired',
  'disk.low',
  'task.result',
];

/** Short headline for an event, used as the channel title/subject. */
export function eventTitle(event: NotificationEvent): string {
  switch (event.type) {
    case 'monitor.newResults':
      return `New results: ${event.sourceName ?? event.sourceId}`;
    case 'download.batchCompleted':
      return 'Download batch completed';
    case 'download.failed':
      return 'Download failed';
    case 'source.failure':
      return `Source failure: ${event.sourceName ?? event.sourceId}`;
    case 'auth.expired':
      return `Auth expired: ${event.sourceName ?? event.sourceId ?? 'unknown source'}`;
    case 'disk.low':
      return 'Low disk space';
    case 'task.result':
      return `Task ${event.status}`;
  }
}

/** One-paragraph body for an event, before any `detail` appendix. */
export function eventMessage(event: NotificationEvent): string {
  switch (event.type) {
    case 'monitor.newResults':
      return `${event.count} new result${event.count === 1 ? '' : 's'} from ${event.sourceName ?? event.sourceId}.`;
    case 'download.batchCompleted': {
      const total = event.total !== undefined ? ` of ${event.total}` : '';
      const failed = event.failed > 0 ? `, ${event.failed} failed` : '';
      return `Downloaded ${event.downloaded}${total}${failed}.`;
    }
    case 'download.failed':
      return event.message;
    case 'source.failure':
      return event.message;
    case 'auth.expired':
      return event.message ?? `Credentials for ${event.sourceName ?? event.sourceId ?? 'a source'} need attention.`;
    case 'disk.low':
      return event.message ?? `Free space is low${event.path ? ` on ${event.path}` : ''}.`;
    case 'task.result':
      return event.message ?? `Task ${event.taskId ?? ''} ${event.status}.`.trim();
  }
}

function renderDetail(detail: Readonly<Record<string, unknown>> | undefined): string[] {
  if (!detail) return [];
  const lines: string[] = [];
  for (const [key, value] of Object.entries(detail)) {
    if (value === undefined || value === null) continue;
    lines.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
  }
  return lines;
}

/** The full text a channel delivers: title, message, then detail lines. */
export function eventText(event: NotificationEvent): string {
  const lines = [eventTitle(event), '', eventMessage(event)];
  const detail = renderDetail(event.detail);
  if (detail.length > 0) lines.push('', ...detail);
  return lines.join('\n');
}
