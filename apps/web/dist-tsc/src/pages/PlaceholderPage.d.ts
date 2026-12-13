import type { ReactNode } from 'react';
export interface PlaceholderSpec {
    title: string;
    description: string;
    emptyTitle: string;
    emptyDescription: ReactNode;
    apiDocs?: {
        href: string;
        label: string;
    };
}
/**
 * A real, fully-routed page whose data source is not yet mounted:
 * header + description + an honest empty state naming what will live here.
 */
export declare function PlaceholderPage({ spec }: {
    spec: PlaceholderSpec;
}): import("react").JSX.Element;
export declare const placeholderSpecs: {
    sessions: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    library: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    favorites: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    savedSearches: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    monitors: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    automations: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    history: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    analytics: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    network: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
    logs: {
        title: string;
        description: string;
        emptyTitle: string;
        emptyDescription: string;
    };
};
