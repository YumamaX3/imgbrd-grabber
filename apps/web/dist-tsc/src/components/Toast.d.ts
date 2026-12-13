import type { ReactNode } from 'react';
export type ToastTone = 'success' | 'error' | 'info' | 'warning';
export interface Toast {
    id: number;
    tone: ToastTone;
    title: string;
    description?: string;
}
interface ToastContextValue {
    toasts: Toast[];
    push: (toast: Omit<Toast, 'id'>) => number;
    dismiss: (id: number) => void;
}
export declare function ToastProvider({ children }: {
    children: ReactNode;
}): import("react").JSX.Element;
export declare function useToast(): Omit<ToastContextValue, 'toasts'>;
export {};
