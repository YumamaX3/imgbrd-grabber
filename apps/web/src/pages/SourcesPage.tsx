import { RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Table } from '../components/Table';
import { SkeletonTable } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ApiError } from '../api/client';
import { useSources } from '../api/queries';
import type { SourceSummary } from '../api/types';

const HEALTH_TONE = {
  online: 'success',
  degraded: 'warning',
  offline: 'danger',
  unknown: 'neutral',
} as const;

export function SourcesPage() {
  const sources = useSources();

  return (
    <Page
      header={{
        title: 'Sources',
        description: 'Installed site sources, the APIs each exposes and their live health. Sources come from the bundled set and any imported model bundles.',
        apiDocs: { href: '/api/v1/openapi.json', label: 'Sources API' },
        actions: (
          <Button variant="outline" onClick={() => void sources.refetch()} loading={sources.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>
            Refresh
          </Button>
        ),
      }}
    >
      {sources.isLoading ? (
        <SkeletonTable rows={6} cols={3} />
      ) : sources.error ? (
        <EmptyState
          title="Sources could not be loaded"
          description={
            sources.error instanceof ApiError
              ? `${sources.error.code}: ${sources.error.message}`
              : 'An unexpected error occurred while fetching sources.'
          }
          docsLink={{ href: '/api/v1/openapi.json', label: 'Check the sources contract' }}
        />
      ) : sources.data && sources.data.length > 0 ? (
        <Table<SourceSummary>
          rows={sources.data}
          rowKey={(s) => s.id}
          columns={[
            {
              key: 'name',
              header: 'Source',
              render: (s) => (
                <div className="flex flex-col">
                  <span className="font-medium text-fg">{s.name}</span>
                  <span className="font-mono text-xs text-fg-subtle">{s.id}</span>
                </div>
              ),
            },
            {
              key: 'apis',
              header: 'APIs',
              render: (s) => (
                <div className="flex flex-wrap gap-1">
                  {(s.apis ?? []).length === 0 ? <span className="text-fg-subtle">—</span> : null}
                  {(s.apis ?? []).map((api) => (
                    <Badge key={api} tone="neutral">
                      {api}
                    </Badge>
                  ))}
                </div>
              ),
            },
            {
              key: 'health',
              header: 'Health',
              align: 'right',
              render: (s) => (
                <Badge tone={HEALTH_TONE[s.health ?? 'unknown']} dot>
                  {s.health ?? 'unknown'}
                </Badge>
              ),
            },
          ]}
        />
      ) : (
        <EmptyState
          title="No sources installed"
          description="Bundled and imported sources will appear here once the sources API returns them."
          docsLink={{ href: '/api/v1/openapi.json', label: 'Sources API reference' }}
        />
      )}
    </Page>
  );
}
