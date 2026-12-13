export type ThemeMode = 'light' | 'dark' | 'system';
export interface ThemeController {
    mode: ThemeMode;
    resolved: 'light' | 'dark';
    setMode: (mode: ThemeMode) => void;
    toggle: () => void;
}
/** Theme state persisted to localStorage, defaulting to the OS preference. */
export declare function useTheme(): ThemeController;
