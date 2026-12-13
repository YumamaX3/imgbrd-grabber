import type { ReactNode } from 'react';
export interface PageHeaderProps {
    title: string;
    description: ReactNode;
    actions?: ReactNode;
    /** Link to the API docs section that backs this page. */
    apiDocs?: {
        href: string;
        label: string;
    };
    className?: string;
}
export declare function PageHeader({ title, description, actions, apiDocs, className }: PageHeaderProps): import("react").JSX.Element;
/** Standard page wrapper: header + body with consistent rhythm. */
export declare function Page({ header, children }: {
    header: PageHeaderProps;
    children: ReactNode;
}): import("react").JSX.Element;
