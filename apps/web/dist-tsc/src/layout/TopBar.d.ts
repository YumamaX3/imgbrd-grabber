import type { ThemeController } from '../lib/useTheme';
import type { AuthUser } from '../api/types';
export interface TopBarProps {
    theme: ThemeController;
    user?: AuthUser | null;
    onOpenPalette: () => void;
    onOpenMobileNav: () => void;
    notificationCount?: number;
    connectionState?: 'online' | 'offline';
}
export declare function TopBar({ theme, user, onOpenPalette, onOpenMobileNav, notificationCount, connectionState, }: TopBarProps): import("react").JSX.Element;
