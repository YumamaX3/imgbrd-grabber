/**
 * Typed fetch client for the Imgbrd Grabber API (ADR-009).
 * Every non-2xx response carries the single error envelope
 * `{ error: { code, message, details? } }`; it is thrown as an ApiError
 * so callers branch on `code` instead of parsing messages.
 */
export interface ErrorEnvelope {
    error: {
        code: string;
        message: string;
        details?: unknown;
    };
}
export declare class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly details?: unknown;
    constructor(status: number, code: string, message: string, details?: unknown);
    /** The route does not exist yet on this server build. */
    get isNotMounted(): boolean;
    get isUnauthorized(): boolean;
}
export declare function isErrorEnvelope(value: unknown): value is ErrorEnvelope;
export type QueryParams = Record<string, string | number | boolean | null | undefined>;
export interface RequestOptions {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    query?: QueryParams;
    signal?: AbortSignal;
    headers?: Record<string, string>;
}
export declare const API_BASE = "/api/v1";
export declare function apiRequest<T>(path: string, options?: RequestOptions): Promise<T>;
export declare const api: {
    get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) => Promise<T>;
    post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) => Promise<T>;
    patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) => Promise<T>;
    put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) => Promise<T>;
    delete: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) => Promise<T>;
};
