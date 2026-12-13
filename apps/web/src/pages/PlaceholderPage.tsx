import type { ReactNode } from 'react';
import { Page } from '../components/Page';
import { EmptyState } from '../components/EmptyState';

export interface PlaceholderSpec {
  title: string;
  description: string;
  emptyTitle: string;
  emptyDescription: ReactNode;
  apiDocs?: { href: string; label: string };
}

/**
 * A real, fully-routed page whose data source is not yet mounted:
 * header + description + an honest empty state naming what will live here.
 */
export function PlaceholderPage({ spec }: { spec: PlaceholderSpec }) {
  return (
    <Page
      header={{
        title: spec.title,
        description: spec.description,
        apiDocs: spec.apiDocs ?? { href: '/api/v1/openapi.json', label: 'API reference' },
      }}
    >
      <EmptyState title={spec.emptyTitle} description={spec.emptyDescription} docsLink={{ href: '/api/v1/openapi.json', label: 'API reference' }} />
    </Page>
  );
}

export const placeholderSpecs = {
  sessions: {
    title: 'Search Sessions',
    description: 'Running and past searches, each with its source, query and result count.',
    emptyTitle: 'No search sessions yet',
    emptyDescription: 'Searches you start from Explore will appear here with live progress until they finish.',
  },
  library: {
    title: 'Library',
    description: 'Every image you have downloaded, indexed locally and searchable offline.',
    emptyTitle: 'The library is empty',
    emptyDescription: 'Downloaded images land here, deduplicated by md5 and tagged for offline search.',
  },
  favorites: {
    title: 'Favorites',
    description: 'Images you starred, gathered across every source in one place.',
    emptyTitle: 'No favorites yet',
    emptyDescription: 'Star an image anywhere in the app and it collects here.',
  },
  savedSearches: {
    title: 'Saved Searches',
    description: 'Reusable queries you can rerun in one click.',
    emptyTitle: 'No saved searches',
    emptyDescription: 'Save a query from Explore to rerun it later against the same sources and filters.',
  },
  monitors: {
    title: 'Monitors',
    description: 'Watched searches that check on a schedule and notify you about new results.',
    emptyTitle: 'No monitors running',
    emptyDescription: 'A monitor watches a search and raises a notification when new images appear.',
  },
  automations: {
    title: 'Automations',
    description: 'Rules that chain searches, downloads and notifications together.',
    emptyTitle: 'No automations',
    emptyDescription: 'Automations run a saved search, queue matching downloads and notify you of the outcome.',
  },
  history: {
    title: 'History',
    description: 'A chronological record of every search and download.',
    emptyTitle: 'No history yet',
    emptyDescription: 'Every search and download is recorded here as a timeline you can filter.',
  },
  analytics: {
    title: 'Analytics',
    description: 'Download volume, per-source activity and trends over time.',
    emptyTitle: 'Nothing to chart yet',
    emptyDescription: 'Once downloads accumulate, this page charts volume by source and day.',
  },
  network: {
    title: 'Network',
    description: 'Source health, latency and connectivity at a glance.',
    emptyTitle: 'No network data',
    emptyDescription: 'Health probes and latency for every source are summarized here. See Sources for the roster.',
  },
  logs: {
    title: 'Logs',
    description: 'Structured server and worker logs, streamed live.',
    emptyTitle: 'No log stream',
    emptyDescription: 'Logs stream over the event bus once the API is mounted; filter by level and component here.',
  },
} satisfies Record<string, PlaceholderSpec>;
