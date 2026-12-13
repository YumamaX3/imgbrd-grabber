import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Download, Globe, Radar, Zap } from 'lucide-react';
import { Page } from '../components/Page';
import { Badge } from '../components/Badge';
import { SkeletonCard } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ApiError } from '../api/client';
import { useAuthStatus, useCurrentUser, useSources } from '../api/queries';

interface StatProps {
  label: string;
  value: string;
  hint: string;
  icon: typeof Activity;
  to: string;
}

function Stat({ label, value, hint, icon: Icon, to }: StatProps) {
  return (
    <Link
      to={to}
      className="group flex flex-col gap-1 rounded-lg border border-border bg-surface p-4 transition-colors hover:border-border-strong"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{label}</span>
        <Icon className="size-4 text-fg-subtle group-hover:text-accent" aria-hidden="true" />
      </div>
      <span className="text-2xl font-semibold text-fg">{value}</span>
      <span className="text-xs text-fg-muted">{hint}</span>
    </Link>
  );
}

export function OverviewPage() {
  const sources = useSources();
  const auth = useAuthStatus();
  const currentUser = useCurrentUser();

  const sourceList = Array.isArray(sources.data) ? sources.data : [];
  const enabledSources = sourceList.filter((s) => s.enabled).length;
  const totalSources = sourceList.length;

  return (
    <Page
      header={{
        title: 'Overview',
        description: 'A live summary of the grabber: sources reachable, queue activity and quick routes into each desk.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'API reference' },
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sources" value={sources.isLoading ? '…' : String(totalSources)} hint={`${enabledSources} of ${totalSources} enabled`} icon={Globe} to="/sources" />
        <Stat label="Downloads" value="—" hint="Open the queue" icon={Download} to="/downloads" />
        <Stat label="Monitors" value="—" hint="Watched searches" icon={Radar} to="/monitors" />
        <Stat label="Automations" value="—" hint="Chained rules" icon={Zap} to="/automations" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-fg">Recent activity</h2>
            <Link to="/history" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
              History <ArrowRight className="size-3" aria-hidden="true" />
            </Link>
          </div>
          <EmptyState
            compact
            title="Activity will stream here"
            description="Job, search and library events arrive over the live event stream once the API is mounted."
            docsLink={{ href: '/api/v1/openapi.json', label: 'See the events contract' }}
          />
        </div>

        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-fg">Session</h2>
          {auth.isLoading ? (
            <SkeletonCard lines={2} />
          ) : auth.error instanceof ApiError && auth.error.isNotMounted ? (
            <p className="text-sm text-fg-muted">Auth status API is not mounted on this server build yet.</p>
          ) : auth.data ? (
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">State</span>
                <Badge tone={currentUser.data ? 'success' : 'warning'} dot>
                  {auth.data.setupNeeded
                    ? 'Setup required'
                    : currentUser.data
                      ? 'Signed in'
                      : auth.data.authRequired
                        ? 'Signed out'
                        : 'Open'}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">User</span>
                <span className="font-medium text-fg">{currentUser.data?.username ?? '—'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">Role</span>
                <span className="font-medium text-fg">{currentUser.data?.role ?? '—'}</span>
              </div>
            </div>
          ) : null}
          <Link to="/settings" className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
            Manage settings <ArrowRight className="size-3" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </Page>
  );
}
