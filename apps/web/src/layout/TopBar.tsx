import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, LogOut, Moon, Search, Sun, User, UserCog } from 'lucide-react';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Tooltip } from '../components/Tooltip';
import { cn } from '../lib/cn';
import type { ThemeController } from '../lib/useTheme';
import type { AuthUser } from '../api/types';

export interface TopBarProps {
  theme: ThemeController;
  user?: AuthUser | null;
  onOpenPalette: () => void;
  onOpenMobileNav: () => void;
  notificationCount?: number;
  notifications?: import('../api/types').BusEvent[];
  onClearNotifications?: () => void;
  connectionState?: 'online' | 'offline';
}

function useOutsideClose(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, ref, close]);
}

export function TopBar({
  theme,
  user,
  onOpenPalette,
  onOpenMobileNav,
  notificationCount = 0,
  notifications = [],
  onClearNotifications,
  connectionState = 'online',
}: TopBarProps) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const userRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  useOutsideClose(userRef, userMenuOpen, () => setUserMenuOpen(false));
  useOutsideClose(notifRef, notifOpen, () => setNotifOpen(false));

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface/85 px-3 backdrop-blur-md sm:px-4">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <span className="flex flex-col gap-1" aria-hidden="true">
          <span className="h-0.5 w-4 rounded bg-current" />
          <span className="h-0.5 w-4 rounded bg-current" />
          <span className="h-0.5 w-4 rounded bg-current" />
        </span>
      </Button>

      <Link to="/" className="flex items-center gap-2 pr-2" aria-label="Imgbrd Grabber home">
        <img src="/favicon.png" alt="" className="size-7 rounded-md" width={28} height={28} />
        <span className="hidden text-sm font-semibold text-fg sm:inline">Imgbrd Grabber</span>
      </Link>

      <button
        type="button"
        onClick={onOpenPalette}
        className="group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-surface-2 px-3 text-left text-sm text-fg-subtle transition-colors hover:border-border-strong hover:text-fg-muted sm:max-w-md"
        aria-label="Open command palette"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Search pages and actions…</span>
        <kbd className="hidden shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 text-2xs group-hover:inline-flex">
          {navigator.platform.toLowerCase().includes('mac') ? '⌘K' : 'Ctrl K'}
        </kbd>
      </button>

      <div className="ml-auto flex items-center gap-1">
        <span
          className={cn(
            'mr-1 hidden h-2 w-2 rounded-full sm:inline-block',
            connectionState === 'online' ? 'bg-success' : 'bg-danger',
          )}
          role="status"
          aria-label={connectionState === 'online' ? 'Event stream connected' : 'Event stream disconnected'}
        />

        <Tooltip content={theme.resolved === 'dark' ? 'Switch to light' : 'Switch to dark'}>
          <Button
            variant="ghost"
            size="icon"
            onClick={theme.toggle}
            aria-label={theme.resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme.resolved === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </Tooltip>

        <div className="relative" ref={notifRef}>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setNotifOpen((o) => !o)}
            aria-label={`Notifications${notificationCount ? ` (${notificationCount} unread)` : ''}`}
            aria-expanded={notifOpen}
            aria-haspopup="dialog"
          >
            <Bell className="size-4" />
            {notificationCount > 0 ? (
              <span className="absolute right-1.5 top-1.5 flex size-2 rounded-full bg-danger" aria-hidden="true" />
            ) : null}
          </Button>
          {notifOpen ? (
            <div
              role="dialog"
              aria-label="Notifications"
              className="absolute right-0 top-full z-40 mt-1 w-80 animate-rise-in rounded-lg border border-border bg-surface p-3 shadow-[var(--app-shadow)]"
            >
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-fg">Notifications</p>
                <Badge tone="neutral">{notificationCount} new</Badge>
              </div>
              {notifications.length > 0 ? (
                <>
                  <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
                    {notifications.slice(0, 20).map((event) => (
                      <li key={event.id} className="rounded-md bg-surface-2 px-3 py-2 text-xs">
                        <span className="font-medium text-fg">{event.name}</span>{' '}
                        <span className="text-fg-subtle">
                          {new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {onClearNotifications ? (
                    <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={onClearNotifications}>
                      Clear
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="rounded-md bg-surface-2 px-3 py-6 text-center text-xs text-fg-subtle">
                  You are all caught up. Live events appear here as the stream delivers them.
                </p>
              )}
            </div>
          ) : null}
        </div>

        <div className="relative" ref={userRef}>
          <button
            type="button"
            onClick={() => setUserMenuOpen((o) => !o)}
            aria-label="User menu"
            aria-expanded={userMenuOpen}
            aria-haspopup="menu"
            className="ml-1 flex size-8 items-center justify-center rounded-full border border-border bg-surface-2 text-fg-muted transition-colors hover:text-fg"
          >
            <User className="size-4" aria-hidden="true" />
          </button>
          {userMenuOpen ? (
            <div
              role="menu"
              aria-label="User"
              className="absolute right-0 top-full z-40 mt-1 w-56 animate-rise-in rounded-lg border border-border bg-surface p-1 shadow-[var(--app-shadow)]"
            >
              <div className="border-b border-border px-3 py-2">
                <p className="truncate text-sm font-medium text-fg">{user?.username ?? 'Not signed in'}</p>
                <p className="text-xs text-fg-subtle">{user ? `Signed in as ${user.role}` : 'Connect the auth API'}</p>
              </div>
              <Link
                to="/settings"
                role="menuitem"
                onClick={() => setUserMenuOpen(false)}
                className="flex items-center gap-2 rounded px-3 py-2 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg"
              >
                <UserCog className="size-4" aria-hidden="true" /> Account settings
              </Link>
              <Link
                to="/settings"
                role="menuitem"
                onClick={() => setUserMenuOpen(false)}
                className="flex items-center gap-2 rounded px-3 py-2 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg"
              >
                <LogOut className="size-4" aria-hidden="true" /> Sign out
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
