import type { AppSettingsPatch, AuthStatus, AuthUser, BusEvent, SearchRequestBody, SearchResultPage, SettingEntry } from './types';
export declare const queryKeys: {
    authStatus: readonly ['auth', 'status'];
    authMe: readonly ['auth', 'me'];
    settings: readonly ['settings'];
    sources: readonly ['sources'];
    events: readonly ['events'];
};
export declare function useAuthStatus(): import("@tanstack/react-query").UseQueryResult<AuthStatus, Error>;
export declare function useCurrentUser(): import("@tanstack/react-query").UseQueryResult<AuthUser | null, Error>;
export declare function useSettings(): import("@tanstack/react-query").UseQueryResult<SettingEntry[], Error>;
/** Persist a sparse settings patch through the mounted PATCH /settings route.
 * The caller invalidates the settings query on success (it owns the feedback). */
export declare function useSettingsSave(): import("@tanstack/react-query").UseMutationResult<unknown, Error, AppSettingsPatch, unknown>;
export declare function useSources(): import("@tanstack/react-query").UseQueryResult<{
    id: string;
    name: string;
    enabled: boolean;
}[], Error>;
/** Run one search page against the real multi-source engine (POST /search). */
export declare function useSearch(): import("@tanstack/react-query").UseMutationResult<SearchResultPage, Error, SearchRequestBody, unknown>;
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
export declare function useEventStream(onState?: (s: EventStreamState) => void): EventStreamState;
