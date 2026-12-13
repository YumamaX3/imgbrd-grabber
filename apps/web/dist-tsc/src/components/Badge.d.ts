import type { ReactNode } from 'react';
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'danger' | 'warning' | 'info';
export type BadgeSize = 'sm' | 'md';
export interface BadgeProps {
    tone?: BadgeTone;
    size?: BadgeSize;
    icon?: ReactNode;
    children: ReactNode;
    className?: string;
    dot?: boolean;
}
export declare function Badge({ tone, size, icon, children, className, dot }: BadgeProps): import("react").JSX.Element;
