import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NAV_GROUPS } from './nav';
import { cn } from '../lib/cn';
import { Tooltip } from '../components/Tooltip';

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Called after a nav link is followed (closes the mobile drawer). */
  onNavigate?: () => void;
}

const COLLAPSE_KEY = 'ig-sidebar-collapsed';

export function readSidebarCollapsed(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(COLLAPSE_KEY) === '1';
}

export function persistSidebarCollapsed(collapsed: boolean): void {
  localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
}

export function Sidebar({ collapsed, onToggleCollapsed, onNavigate }: SidebarProps) {
  return (
    <nav aria-label="Primary" className="flex h-full flex-col gap-1 overflow-y-auto px-2 py-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.id} className="flex flex-col gap-0.5">
          <p
            className={cn(
              'px-2 pb-1 pt-3 text-2xs font-semibold uppercase tracking-wider text-fg-subtle',
              collapsed && 'sr-only',
            )}
          >
            {group.label}
          </p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const link = (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'group relative flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium transition-colors',
                    collapsed && 'justify-center px-0',
                    isActive
                      ? 'bg-accent-soft text-accent'
                      : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
                    {isActive && !collapsed ? (
                      <ChevronRight className="ml-auto size-3.5 opacity-70" aria-hidden="true" />
                    ) : null}
                  </>
                )}
              </NavLink>
            );
            return collapsed ? (
              <Tooltip key={item.to} content={item.label} side="bottom">
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </div>
      ))}
      <div className="mt-auto pt-2">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-pressed={collapsed}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="size-4" aria-hidden="true" />
          )}
          <span className={cn(collapsed && 'sr-only')}>Collapse</span>
        </button>
      </div>
    </nav>
  );
}

/** Keeps the sidebar collapse choice in localStorage across reloads. */
export function useSidebarCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  useEffect(() => persistSidebarCollapsed(collapsed), [collapsed]);
  return [collapsed, setCollapsed];
}
