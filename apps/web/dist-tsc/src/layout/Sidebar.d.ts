export interface SidebarProps {
    collapsed: boolean;
    onToggleCollapsed: () => void;
    /** Called after a nav link is followed (closes the mobile drawer). */
    onNavigate?: () => void;
}
export declare function readSidebarCollapsed(): boolean;
export declare function persistSidebarCollapsed(collapsed: boolean): void;
export declare function Sidebar({ collapsed, onToggleCollapsed, onNavigate }: SidebarProps): import("react").JSX.Element;
/** Keeps the sidebar collapse choice in localStorage across reloads. */
export declare function useSidebarCollapsed(): [boolean, (next: boolean) => void];
