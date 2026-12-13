import type { LucideIcon } from 'lucide-react';
export interface NavItem {
    to: string;
    label: string;
    icon: LucideIcon;
    description: string;
    /** Extra terms the command palette matches on. */
    keywords?: string[];
}
export interface NavGroup {
    id: string;
    label: string;
    items: NavItem[];
}
export declare const NAV_GROUPS: NavGroup[];
export declare const ALL_NAV_ITEMS: NavItem[];
