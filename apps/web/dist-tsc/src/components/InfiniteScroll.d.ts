export interface InfiniteScrollProps {
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => void;
    children?: React.ReactNode;
}
/**
 * Sentinel that calls fetchNextPage when scrolled into view.
 * Ready for the search API's cursor pagination; renders nothing extra when done.
 */
export declare function InfiniteScroll({ hasNextPage, isFetchingNextPage, fetchNextPage }: InfiniteScrollProps): import("react").JSX.Element | null;
