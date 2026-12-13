import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  Bookmark,
  Bell,
  ChartColumn,
  Clock,
  Compass,
  Download,
  Globe,
  Heart,
  Info,
  LayoutDashboard,
  Library,
  Network,
  Radar,
  ScrollText,
  Search,
  Settings,
  Zap,
} from 'lucide-react';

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

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'home',
    label: 'Home',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, description: 'Dashboard summary: activity, queue health, recent events.', keywords: ['dashboard', 'home', 'summary'] },
      { to: '/explore', label: 'Explore', icon: Compass, description: 'Search every source with filters and an infinite results grid.', keywords: ['search', 'browse', 'query'] },
    ],
  },
  {
    id: 'collect',
    label: 'Collect',
    items: [
      { to: '/downloads', label: 'Downloads', icon: Download, description: 'Live download queue with status chips and bulk actions.', keywords: ['queue', 'jobs', 'transfer'] },
      { to: '/sessions', label: 'Search Sessions', icon: Search, description: 'Running and past searches with their result counts.', keywords: ['search', 'sessions'] },
      { to: '/monitors', label: 'Monitors', icon: Radar, description: 'Watched searches that notify on new results.', keywords: ['watch', 'radar', 'alerts'] },
      { to: '/automations', label: 'Automations', icon: Zap, description: 'Rules that chain searches, downloads and notifications.', keywords: ['rules', 'workflow', 'zap'] },
    ],
  },
  {
    id: 'keep',
    label: 'Keep',
    items: [
      { to: '/library', label: 'Library', icon: Library, description: 'Everything downloaded, indexed and searchable locally.', keywords: ['archive', 'collection'] },
      { to: '/favorites', label: 'Favorites', icon: Heart, description: 'Images you starred across every source.', keywords: ['starred', 'liked'] },
      { to: '/saved-searches', label: 'Saved Searches', icon: Bookmark, description: 'Reusable queries you can rerun any time.', keywords: ['bookmark', 'presets'] },
    ],
  },
  {
    id: 'observe',
    label: 'Observe',
    items: [
      { to: '/history', label: 'History', icon: Clock, description: 'A timeline of every search and download.', keywords: ['timeline', 'activity', 'past'] },
      { to: '/analytics', label: 'Analytics', icon: ChartColumn, description: 'Volume, sources and download trends over time.', keywords: ['stats', 'charts', 'metrics'] },
      { to: '/network', label: 'Network', icon: Network, description: 'Source health, latency and connectivity at a glance.', keywords: ['health', 'latency', 'connectivity'] },
      { to: '/logs', label: 'Logs', icon: ScrollText, description: 'Structured server and worker logs, live.', keywords: ['diagnostics', 'events', 'debug'] },
    ],
  },
  {
    id: 'manage',
    label: 'Manage',
    items: [
      { to: '/sources', label: 'Sources', icon: Globe, description: 'Installed site sources, their APIs and health.', keywords: ['sites', 'sources', 'providers'] },
      { to: '/notifications', label: 'Notifications', icon: Bell, description: 'Alert channels for monitors, automations and failures.', keywords: ['alerts', 'webhook', 'telegram', 'discord'] },
      { to: '/backup', label: 'Backup', icon: Archive, description: 'Database backups, config export and restore.', keywords: ['restore', 'snapshot', 'export'] },
      { to: '/settings', label: 'Settings', icon: Settings, description: 'Server configuration and account preferences.', keywords: ['config', 'preferences', 'account'] },
      { to: '/about', label: 'About', icon: Info, description: 'Version, build and project links.', keywords: ['version', 'build', 'credits'] },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
