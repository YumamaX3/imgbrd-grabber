import { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Drawer } from '../components/Drawer';
import { Sidebar, useSidebarCollapsed } from './Sidebar';
import { TopBar } from './TopBar';
import { CommandPalette } from './CommandPalette';
import { cn } from '../lib/cn';
import { useTheme } from '../lib/useTheme';
import { useCurrentUser, useEventStream, type EventStreamState } from '../api/queries';
import type { BusEvent } from '../api/types';

/** Persistent application chrome around every routed page. */
export function AppShell() {
  const theme = useTheme();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [notifications, setNotifications] = useState<BusEvent[]>([]);
  const currentUser = useCurrentUser();

  const onStreamState = useCallback((s: EventStreamState) => {
    setConnected(s.connected);
    const event = s.lastEvent;
    if (event) {
      setNotifications((prev) =>
        prev.some((e) => e.id === event.id) ? prev : [event, ...prev].slice(0, 50),
      );
    }
  }, []);
  useEventStream(onStreamState);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex min-h-dvh bg-bg text-fg">
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-border bg-surface transition-[width] duration-200 lg:flex lg:flex-col',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <Sidebar collapsed={collapsed} onToggleCollapsed={() => setCollapsed(!collapsed)} />
      </aside>

      <Drawer open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} title="Navigation" side="left" className="lg:hidden">
        <div className="-mx-5 -my-4">
          <Sidebar collapsed={false} onToggleCollapsed={() => undefined} onNavigate={() => setMobileNavOpen(false)} />
        </div>
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          theme={theme}
          user={currentUser.data ?? null}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          notificationCount={notifications.length}
          notifications={notifications}
          onClearNotifications={() => setNotifications([])}
          connectionState={connected ? 'online' : 'offline'}
        />
        <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
