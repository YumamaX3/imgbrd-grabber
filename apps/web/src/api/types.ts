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
