/** Response shapes for the API routes the dashboard consumes. */
export interface AuthUser {
    id: number;
    username: string;
    role: 'admin' | 'user';
    displayName?: string | null;
    createdAt?: string;
}
export interface AuthStatus {
    /** True on a fresh install before the admin account exists. */
    setupRequired: boolean;
    authenticated: boolean;
    user?: AuthUser | null;
    /** Which auth methods the server offers (local always; extras when configured). */
    methods?: string[];
    oidcEnabled?: boolean;
}
export interface SourceHealth {
    id: string;
    name: string;
    status: 'online' | 'degraded' | 'offline' | 'unknown';
    message?: string;
    checkedAt?: string;
    latencyMs?: number;
}
export interface SourceSummary {
    id: string;
    name: string;
    iconUrl?: string;
    enabled?: boolean;
    apis?: string[];
    categories?: string[];
    health?: SourceHealth['status'];
}
export interface AppSettings {
    [key: string]: unknown;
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
export type JobState = 'pending' | 'queued' | 'resolving' | 'downloading' | 'verifying' | 'processing' | 'completed' | 'failed' | 'retrying' | 'paused' | 'cancelled' | 'skipped' | 'duplicate';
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
