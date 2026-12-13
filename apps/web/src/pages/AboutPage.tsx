import { Page } from '../components/Page';
import { Badge } from '../components/Badge';

const LINKS = [
  { label: 'API reference', href: '/api/v1/openapi.json', hint: 'OpenAPI schema for every mounted route' },
  { label: 'Upstream project', href: 'https://github.com/Bionus/imgbrd-grabber', hint: 'The original Imgbrd-Grabber' },
  { label: 'Docs', href: '/docs', hint: 'Architecture and search syntax' },
];

export function AboutPage() {
  return (
    <Page
      header={{
        title: 'About',
        description: 'Version, build and project links for this dashboard.',
      }}
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <div className="flex items-center gap-3">
            <img src="/logo-512.png" alt="Imgbrd Grabber logo" className="size-12 rounded-lg" width={48} height={48} />
            <div className="flex flex-col">
              <h2 className="text-lg font-semibold text-fg">Imgbrd Grabber</h2>
              <p className="text-sm text-fg-muted">Docker-native web platform successor to Imgbrd-Grabber.</p>
            </div>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div className="flex items-center justify-between rounded-md bg-surface-2 px-3 py-2">
              <dt className="text-fg-muted">Dashboard</dt>
              <dd className="font-mono text-xs text-fg">
                <Badge tone="accent">@grabber/web</Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between rounded-md bg-surface-2 px-3 py-2">
              <dt className="text-fg-muted">License</dt>
              <dd className="font-mono text-xs text-fg">GPL-3.0-or-later</dd>
            </div>
          </dl>
        </section>

        <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-fg">Links</h2>
          <ul className="flex flex-col gap-1">
            {LINKS.map((l) => (
              <li key={l.label}>
                <a
                  href={l.href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex flex-col rounded-md px-3 py-2 transition-colors hover:bg-surface-2"
                >
                  <span className="text-sm font-medium text-accent">{l.label}</span>
                  <span className="text-xs text-fg-subtle">{l.hint}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Page>
  );
}
