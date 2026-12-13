import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
    label?: ReactNode;
    hint?: ReactNode;
    error?: ReactNode;
    leadingIcon?: ReactNode;
    trailingSlot?: ReactNode;
    ref?: Ref<HTMLInputElement>;
}
export declare function Input({ label, hint, error, leadingIcon, trailingSlot, className, id, ...rest }: InputProps): import("react").JSX.Element;
