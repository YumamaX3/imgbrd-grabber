import type { ReactNode } from 'react';
export type DrawerSide = 'left' | 'right' | 'bottom';
export interface DrawerProps {
    open: boolean;
    onClose: () => void;
    title: ReactNode;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    side?: DrawerSide;
    className?: string;
}
export declare function Drawer({ open, onClose, title, description, children, footer, side, className }: DrawerProps): import("react").ReactPortal | null;
