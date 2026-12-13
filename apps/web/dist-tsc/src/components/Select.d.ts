import type { ReactNode, Ref, SelectHTMLAttributes } from 'react';
export interface SelectOption {
    value: string;
    label: string;
    disabled?: boolean;
}
export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
    label?: ReactNode;
    hint?: ReactNode;
    error?: ReactNode;
    options: readonly SelectOption[];
    placeholder?: string;
    ref?: Ref<HTMLSelectElement>;
}
export declare function Select({ label, hint, error, options, placeholder, className, id, ...rest }: SelectProps): import("react").JSX.Element;
