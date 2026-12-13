import type { ReactNode } from 'react';
export interface Column<T> {
    key: string;
    header: ReactNode;
    render: (row: T) => ReactNode;
    className?: string;
    headerClassName?: string;
    align?: 'left' | 'right' | 'center';
}
export interface TableProps<T> {
    columns: readonly Column<T>[];
    rows: readonly T[];
    rowKey: (row: T) => string | number;
    caption?: string;
    empty?: ReactNode;
    className?: string;
    stickyHeader?: boolean;
}
/** Semantic, keyboard-scrollable data table with an in-table empty state. */
export declare function Table<T>({ columns, rows, rowKey, caption, empty, className, stickyHeader }: TableProps<T>): import("react").JSX.Element;
