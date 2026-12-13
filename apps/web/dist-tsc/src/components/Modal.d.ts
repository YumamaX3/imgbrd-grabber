import type { ReactNode } from 'react';
export type OverlaySize = 'sm' | 'md' | 'lg' | 'xl';
/**
 * Shared overlay behavior for Modal and Drawer: focus trap, Escape to close,
 * focus restore to the trigger, scroll lock and an accessible dialog wrapper.
 */
export declare function useOverlay(open: boolean, onClose: () => void): {
    containerRef: React.RefObject<HTMLDivElement | null>;
    titleId: string;
};
export interface ModalProps {
    open: boolean;
    onClose: () => void;
    title: ReactNode;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    size?: OverlaySize;
}
export declare function Modal({ open, onClose, title, description, children, footer, size }: ModalProps): import("react").ReactPortal | null;
