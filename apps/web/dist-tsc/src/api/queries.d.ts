import type { AppSettings, AuthStatus, AuthUser, BusEvent, SourceSummary } from './types';
export declare const queryKeys: {
    authStatus: readonly ['auth', 'status'];
    authMe: readonly ['auth', 'me'];
    settings: readonly ['settings'];
    sources: readonly ['sources'];
    events: readonly ['events'];
};
export declare function useAuthStatus(): import("@tanstack/react-query").UseQueryResult<AuthStatus, Error>;
export declare function useCurrentUser(): import("@tanstack/react-query").UseQueryResult<AuthUser, Error>;
export declare function useSettings(): import("@tanstack/react-query").UseQueryResult<AppSettings, Error>;
export declare function useSources(): import("@tanstack/react-query").UseQueryResult<SourceSummary[], Error>;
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
