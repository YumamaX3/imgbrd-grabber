import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    loading?: boolean;
    leadingIcon?: ReactNode;
    trailingIcon?: ReactNode;
    ref?: Ref<HTMLButtonElement>;
}
export declare function Button({ variant, size, loading, leadingIcon, trailingIcon, className, children, disabled, type, ...rest }: ButtonProps): import("react").JSX.Element;
