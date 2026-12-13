export type ClassValue = string | number | null | undefined | false | ClassValue[] | Record<string, boolean | null | undefined>;
/** Join class names, dropping falsy entries and flattening arrays/objects. */
export declare function cn(...inputs: ClassValue[]): string;
