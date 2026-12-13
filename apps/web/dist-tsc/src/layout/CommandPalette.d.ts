export interface CommandPaletteProps {
    open: boolean;
    onClose: () => void;
}
/** Ctrl/Cmd+K palette: filterable list of every page, keyboard-driven. */
export declare function CommandPalette({ open, onClose }: CommandPaletteProps): import("react").JSX.Element | null;
