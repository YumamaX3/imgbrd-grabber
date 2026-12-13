/** Response shapes for the API routes the dashboard consumes. */

export interface AuthUser {
  id: number;
  username: string;
  role: 'admin' | 'user';
  displayName?: string | null;
  email?: string | null;
}

/**
 * Mirrors GET /auth/status exactly: { setupNeeded, authRequired, oidcEnabled }.
 * Signed-in state comes from GET /auth/me, never from this payload; an earlier
 * alias invented `setupRequired`/`authenticated` fields the API never sends.
 */
export interface AuthStatus {
  setupNeeded: boolean;
  authRequired: boolean;
  oidcEnabled: boolean;
}

// Source health is a planned probe result, not a backend field today.
// SourceSummary deliberately carries no health field: the API returns only
// id/name/enabled (plus operational fields consumers ignore), and deriving a
// status from the absence of data would invent reachability.
export interface SourceSummary {
  id: string;
  name: string;
  iconUrl?: string;
  enabled?: boolean;
}

/** Mirrors a registry entry from GET /settings and PATCH /settings. */
export interface SettingEntry {
  key: string;
  value: unknown;
  schemaDefault: unknown;
  description: string;
  updatedAt: string | null;
}

/** Settings patch body: a sparse map of key -> new value. */
export type AppSettingsPatch = Record<string, unknown>;

/** One normalized image returned by POST /api/v1/search (MergedImage subset
 * the Explore grid renders; carriers/ratings/etc. are present but unused). */
export interface SearchImage {
  key: string;
  sourceId: string;
  sourceName?: string;
  id?: string | number;
  md5?: string;
  fileUrl?: string;
  sampleUrl?: string;
  previewUrl?: string;
  pageUrl?: string;
  width?: number;
  height?: number;
  score?: number;
  rating?: string;
}

/** POST /api/v1/search response (runSearch result + descriptors). */
export interface SearchResultPage {
  images: SearchImage[];
  errors: Array<{ sourceId: string; message: string; code?: string }>;
  pageCount: number;
  attempted: string[];
  completed: string[];
  fromCache: boolean;
}

/** POST /api/v1/search request body (mirrors the route's zod schema). */
export interface SearchRequestBody {
  query: string;
  sources?: string[];
  page: number;
  limit: number;
  sort: 'source' | 'date' | 'score' | 'resolution' | 'random';
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface SetupRequest extends LoginRequest {
  confirmPassword: string;
}

/** One event pushed over SSE (`/events`), matching @grabber/shared's BusEvent. */
export interface BusEvent<T = unknown> {
  id: number;
  name: string;
  at: string;
  data: T;
}

/** Mirrors @grabber/domain's JobView (the download engine's durable job record). */
export type JobState =
  | 'pending'
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'verifying'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'retrying'
  | 'paused'
  | 'cancelled'
  | 'skipped'
  | 'duplicate';

export interface JobView {
  id: number;
  state: JobState;
  sourceId: string | null;
  imageKey: string | null;
  fileUrl: string | null;
  targetPath: string | null;
  bytesTotal: number | null;
  bytesDone: number;
  speedBps: number | null;
  attempt: number;
  maxAttempts: number;
  priority: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

// ---- Library (GET /library*) ---------------------------------------------
/** Mirrors @grabber/library's LibraryFile as returned by GET /library. */
export interface LibraryFileView {
  path: string;
  size: number;
  mtime: number;
  ext: string;
  md5?: string;
  sha256?: string;
  width?: number;
  height?: number;
  sourceId?: string;
  imageKey?: string;
  deletedAt: number | null;
}

export interface LibraryStats {
  total: number;
  live: number;
  deleted: number;
  bytes: number;
  duplicates: number;
}

/** Shape of one duplicates group (GET /library/duplicates); fields beyond
 * md5/count/wastedBytes are render-defensive in consumers. */
export interface DuplicateGroupView {
  md5: string;
  count: number;
  wastedBytes: number;
  paths?: string[];
  [key: string]: unknown;
}

// ---- Monitors / favorites / saved searches (mounted at /) ------------------
export type NotificationPolicy = 'none' | 'errors' | 'new' | 'always';

/** Mirrors @grabber/scheduler's Monitor. */
export interface MonitorView {
  id: string;
  name: string;
  query: string;
  sourceIds: string[];
  intervalMinutes: number;
  downloadProfileId: string;
  autoDownload: boolean;
  maxItemsPerRun: number | null;
  delayNewMinutes: number;
  notificationPolicy: NotificationPolicy;
  enabled: boolean;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
}

export interface MonitorFields {
  name: string;
  query: string;
  sourceIds?: string[];
  intervalMinutes?: number;
  profileId?: number | null;
  autoDownload?: boolean;
  maxItemsPerRun?: number | null;
  delayNewMinutes?: number;
  notificationPolicy?: NotificationPolicy;
}

/** Mirrors @grabber/scheduler's MonitorRun (GET /runs, /monitors/:id/runs). */
export interface MonitorRunView {
  monitorId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'success' | 'failed' | 'skipped';
  newCount: number;
  downloadedCount: number;
  errorCount: number;
  durationMs: number;
  error: string | null;
}

/** Drizzle row for the favorites table (GET /favorites). */
export interface FavoriteView {
  id: number;
  name: string | null;
  tags: string;
  group: string | null;
  thumbnail: string | null;
  profileId: number | null;
  createdAt: string;
}

export interface FavoriteFields {
  name?: string;
  tags: string;
  group?: string;
  thumbnail?: string;
  profileId?: number | null;
}

/** Drizzle row for saved_searches; sourceIds/filters are stored JSON strings. */
export interface SavedSearchView {
  id: number;
  name: string;
  query: string;
  sourceIds: string;
  filters: string;
  group: string | null;
  schedule: string | null;
  createdAt: string;
}

export interface SavedSearchFields {
  name: string;
  query: string;
  sourceIds?: string[];
  filters?: Record<string, unknown>;
  group?: string;
  schedule?: string;
}

// ---- Remaining engines (analytics/automations/backup/network/notify) -------
/** Drizzle row with definition parsed from its stored JSON (GET /automations). */
export interface AutomationView {
  id: number;
  name: string;
  enabled: boolean;
  definition: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationFields {
  name: string;
  enabled?: boolean;
  definition: unknown;
}

export interface AnalyticsOverview {
  jobsByState: Record<string, number>;
  downloads: { total: number; completed: number; failed: number; duplicate: number };
  library: { files: number; bytes: number };
  activeMonitors: number;
  sourcesEnabled: number;
  images: number;
}

export interface DayCount {
  day: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
}

export interface SourceCount {
  sourceId: string;
  total: number;
  completed: number;
  failed: number;
  duplicate: number;
}

export interface MonitorRunRow {
  monitorId: number;
  monitorName: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  successCount: number;
  errorCount: number;
  totalRuns: number;
}

export interface SourceHealthRow {
  sourceId: string;
  requests: number;
  errors: number;
  avgMs: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
}

export interface StorageByExtRow {
  ext: string;
  files: number;
  bytes: number;
}

/** GET /network/proxy — credentials are redacted server-side. */
export interface ProxyView {
  proxy: { http: string | null; https: string | null; socks: string | null };
  userAgent: string;
  ssrf: { allowPrivate: boolean; allowHosts: string[] };
}

export interface ProxyTestResult {
  resolution: { proxyUrl: string | null; layer: string; bypassed: boolean };
  result: Record<string, unknown>;
}

/** Redacted notification summary (GET /notifications); secrets never echo. */
export interface NotificationView {
  id: number;
  channel: string;
  name: string;
  enabled: boolean;
  configSummary: Record<string, unknown>;
  events: string[];
  createdAt: string;
}

export interface NotificationFields {
  channel: 'webhook' | 'telegram' | 'discord' | 'ntfy' | 'gotify';
  name: string;
  enabled?: boolean;
  config?: Record<string, unknown>;
  events?: string[];
}

export interface BackupView {
  name: string;
  path?: string;
  size?: number;
  createdAt?: string;
  [key: string]: unknown;
}
