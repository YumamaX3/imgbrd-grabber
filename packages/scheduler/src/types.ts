/**
 * Scheduler domain types: persistent monitors, their runs, and the incremental
 * search cursor each monitor carries between runs.
 */

export const NOTIFICATION_POLICIES = ['none', 'errors', 'new', 'always'] as const;

export type NotificationPolicy = (typeof NOTIFICATION_POLICIES)[number];

export interface Monitor {
  id: string;
  name: string;
  query: string;
  sourceIds: string[];
  intervalMinutes: number;
  downloadProfileId: string;
  autoDownload: boolean;
  /** Maximum images admitted per run; null means unlimited. */
  maxItemsPerRun: number | null;
  /** Images younger than this are held back for a later run; 0 disables the delay. */
  delayNewMinutes: number;
  notificationPolicy: NotificationPolicy;
  enabled: boolean;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
}

export const MONITOR_RUN_STATUSES = ['running', 'success', 'failed', 'skipped'] as const;

export type MonitorRunStatus = (typeof MONITOR_RUN_STATUSES)[number];

export interface MonitorRun {
  monitorId: string;
  startedAt: string;
  finishedAt: string | null;
  status: MonitorRunStatus;
  /** Images admitted for processing (after cursor, delay and cap). */
  newCount: number;
  downloadedCount: number;
  errorCount: number;
  durationMs: number;
  error: string | null;
}

/**
 * Watermark of the newest image a monitor has consumed.
 * `minDate` is the image's `createdAt` (ISO) and `minId` its source id at that date.
 * An image is new when its (date, id) sorts strictly above the cursor.
 */
export interface MonitorCursor {
  minDate: string | null;
  minId: string | number | null;
}
