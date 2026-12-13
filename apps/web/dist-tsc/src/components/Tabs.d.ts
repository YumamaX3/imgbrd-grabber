import type { ReactNode } from 'react';
export interface TabItem {
    value: string;
    label: ReactNode;
    icon?: ReactNode;
    disabled?: boolean;
}
export interface TabsProps {
    items: readonly TabItem[];
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    className?: string;
    /** Id prefix for tab and panel ids; TabPanel receives `${id}-${value}`. */
    id?: string;
}
/** Accessible tab list (WAI-ARIA tabs pattern) with roving focus and arrow-key navigation. */
export declare function Tabs({ items, value, onChange, ariaLabel, className, id }: TabsProps): import("react").JSX.Element;
export declare function TabPanel({ id, active, children }: {
    id: string;
    active: string;
    children: ReactNode;
}): import("react").JSX.Element;
