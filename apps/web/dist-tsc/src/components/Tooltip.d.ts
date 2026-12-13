import type { ReactNode } from 'react';
import type { ReactElement } from 'react';
export interface TooltipProps {
    content: ReactNode;
    children: ReactElement;
    side?: 'top' | 'bottom';
    className?: string;
}
/**
 * Accessible tooltip: shown on hover AND keyboard focus, wired with
 * aria-describedby, hidden from the accessibility tree when closed.
 * The trigger must be focusable (a button, link or input).
 */
export declare function Tooltip({ content, children, side, className }: TooltipProps): import("react").JSX.Element;
