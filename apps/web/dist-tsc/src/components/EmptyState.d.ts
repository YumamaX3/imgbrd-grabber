import type { ReactNode } from 'react';
export interface EmptyStateProps {
    title: string;
    description: ReactNode;
    icon?: 'inbox' | 'search';
    action?: ReactNode;
    docsLink?: {
        href: string;
        label: string;
    };
    className?: string;
    compact?: boolean;
}
/** Honest empty state: says what will live here and where the API contract is. */
export declare function EmptyState({ title, description, icon, action, docsLink, className, compact }: EmptyStateProps): import("react").JSX.Element;
