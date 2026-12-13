import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
    label?: ReactNode;
    description?: ReactNode;
    indeterminate?: boolean;
    ref?: Ref<HTMLInputElement>;
}
export declare function Checkbox({ label, description, indeterminate, className, id, checked, ...rest }: CheckboxProps): import("react").JSX.Element;
