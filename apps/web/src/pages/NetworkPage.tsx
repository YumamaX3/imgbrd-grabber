import { useState } from 'react';
import { Network, PlugZap, RefreshCw } from 'lucide-react';
import { Page } from '../components/Page';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Input } from '../components/Input';
import { Select } from '../components/Select';
import { Table } from '../components/Table';
import { EmptyState } from '../components/EmptyState';
import { SkeletonTable } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { ApiError } from '../api/client';
import { useCurrentUser, useProxy, useSourceHealth, useSources, useTestProxy, useTestSource } from '../api/queries';
import type { SourceHealthRow } from '../api/types';

function errMsg(e: unknown): string {
  return e instanceof ApiError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : 'Unexpected error.';
}
function summarizeResult(result: unknown): string {
  if (result && typeof result === 'object') {
    const r = result as Record<string, unknown>;
    const parts: string[] = [];
    for (const k of ['ok', 'reachable', 'status', 'statusCode', 'latencyMs', 'durationMs', 'error', 'message']) {
      if (r[k] !== undefined) parts.push(`${k}: ${String(r[k])}`);
    }
    if (parts.length) return parts.join(' · ');
    const keys = Object.keys(r);
    return keys.length ? keys.slice(0, 6).join(', ') : 'Completed';
  }
  return String(result ?? 'Completed');
}

export function NetworkPage() {
  const toast = useToast();
  const user = useCurrentUser();
  const isAdmin = user.data?.role === 'admin';
  const proxy = useProxy();
  const health = useSourceHealth();
  const sources = useSources();
  const testProxy = useTestProxy();
  const testSource = useTestSource();
  const [proxyUrl, setProxyUrl] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [sourceBaseUrl, setSourceBaseUrl] = useState('');
  const [proxyResult, setProxyResult] = useState<string | null>(null);
  const [sourceResults, setSourceResults] = useState<Record<string, string>>({});

  const runProxyTest = () => {
    if (!proxyUrl.trim()) { toast.push({ tone: 'warning', title: 'Proxy URL required', description: 'Enter a proxy URL first — the API tests exactly what you type.' }); return; }
    setProxyResult(null);
    testProxy.mutate({ proxyUrl: proxyUrl.trim(), ...(targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}) }, {
      onSuccess: (data) => {
        const text = `${data.resolution.layer} · ${data.resolution.bypassed ? 'bypassed' : 'via proxy'} · ${summarizeResult(data.result)}`;
        setProxyResult(text);
        toast.push({ tone: 'success', title: 'Proxy test completed', description: text });
      },
      onError: (e) => { const m = errMsg(e); setProxyResult(m); toast.push({ tone: 'error', title: 'Proxy test failed', description: m }); },
    });
  };

  const runSourceTest = (baseUrl: string, label: string) => {
    if (!baseUrl.trim()) { toast.push({ tone: 'warning', title: 'Base URL required', description: 'The source-test endpoint needs the source base URL — a source id alone is not enough.' }); return; }
    testSource.mutate({ baseUrl: baseUrl.trim() }, {
      onSuccess: (data) => { const text = summarizeResult(data.result); setSourceResults((p) => ({ ...p, [label]: text })); toast.push({ tone: 'success', title: `Source test: ${label}`, description: text }); },
      onError: (e) => { const m = errMsg(e); setSourceResults((p) => ({ ...p, [label]: m })); toast.push({ tone: 'error', title: `Source test failed: ${label}`, description: m }); },
    });
  };

  const sourceOptions = (sources.data ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.id})` }));
  const selectedSource = (sources.data ?? []).find((s) => s.id === sourceId);

  return (
    <Page header={{ title: 'Network', description: 'Proxy resolution and source connectivity. Proxy credentials are redacted by the server; tests run only against the URL you enter.', apiDocs: { href: '/api/v1/openapi.json', label: 'Network API' }, actions: (<Button variant="outline" onClick={() => { void proxy.refetch(); void health.refetch(); }} loading={proxy.isFetching || health.isFetching} leadingIcon={<RefreshCw className="size-4" aria-hidden="true" />}>Refresh</Button>) }}>
      <section aria-labelledby="proxy-heading" className="mb-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="proxy-heading" className="mb-1 flex items-center gap-2 text-base font-semibold text-fg"><Network className="size-4" aria-hidden="true" /> Proxy (redacted)</h2>
        <p className="mb-3 text-sm text-fg-muted">From <span className="font-mono text-xs">GET /network/proxy</span>. Credentials never leave the server — only the redacted proxy URLs are shown.</p>
        {proxy.isLoading ? <SkeletonTable rows={3} cols={2} /> : proxy.error ? (
          <EmptyState compact title="Proxy settings could not be loaded" description={errMsg(proxy.error)} />
        ) : (
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            {(['http', 'https', 'socks'] as const).map((k) => (
              <div key={k} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                <span className="text-fg-muted">{k}</span>
                <span className="truncate font-mono text-xs text-fg">{proxy.data?.proxy[k] ?? '— (not set)'}</span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
              <span className="text-fg-muted">User-Agent</span>
              <span className="truncate font-mono text-xs text-fg">{proxy.data?.userAgent || '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
              <span className="text-fg-muted">SSRF allowPrivate</span>
              <Badge tone={proxy.data?.ssrf.allowPrivate ? 'warning' : 'success'} dot>{proxy.data?.ssrf.allowPrivate ? 'allowed' : 'blocked'}</Badge>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
              <span className="text-fg-muted">SSRF allowHosts</span>
              <span className="truncate font-mono text-xs text-fg">{proxy.data?.ssrf.allowHosts.join(', ') || '—'}</span>
            </div>
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Input label="Test proxy URL" placeholder="http://127.0.0.1:8080" value={proxyUrl} onChange={(e) => setProxyUrl(e.target.value)} disabled={!isAdmin} hint={isAdmin ? undefined : 'Admin sign-in required to run tests.'} />
          <Input label="Target URL (optional)" placeholder="https://example.com/" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} disabled={!isAdmin} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!isAdmin} loading={testProxy.isPending} onClick={runProxyTest} leadingIcon={<PlugZap className="size-3.5" aria-hidden="true" />}>Test proxy</Button>
          {!isAdmin ? <span className="text-xs text-fg-subtle">Read-only: tests are admin-gated by the API.</span> : null}
        </div>
        {proxyResult ? <p className="mt-3 rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-fg" role="status">{proxyResult}</p> : null}
      </section>

      <section aria-labelledby="source-test-heading" className="mb-6 rounded-lg border border-border bg-surface p-4">
        <h2 id="source-test-heading" className="mb-1 text-base font-semibold text-fg">Test a source</h2>
        <p className="mb-3 text-sm text-fg-muted">
          <span className="font-mono text-xs">POST /network/source/test</span> takes a <span className="font-mono text-xs">baseUrl</span>, not a source id — the sources list gives ids/names only, so enter the base URL of the source you picked.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Source" placeholder="Choose a source" options={sourceOptions} value={sourceId} onChange={(e) => setSourceId(e.target.value)} disabled={sources.isLoading} hint={selectedSource ? `Selected: ${selectedSource.name}` : undefined} />
          <Input label="Source base URL" placeholder="https://example-source.test" value={sourceBaseUrl} onChange={(e) => setSourceBaseUrl(e.target.value)} disabled={!isAdmin} />
        </div>
        <div className="mt-3"><Button size="sm" disabled={!isAdmin} loading={testSource.isPending} onClick={() => runSourceTest(sourceBaseUrl, selectedSource ? selectedSource.name : 'custom base URL')} leadingIcon={<PlugZap className="size-3.5" aria-hidden="true" />}>Test source connectivity</Button></div>
        {Object.entries(sourceResults).length ? (
          <ul className="mt-3 flex flex-col gap-1">{Object.entries(sourceResults).map(([k, v]) => <li key={k} className="rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-fg" role="status"><span className="font-semibold">{k}:</span> {v}</li>)}</ul>
        ) : null}
      </section>

      <section aria-labelledby="health-heading">
        <h2 id="health-heading" className="mb-2 text-base font-semibold text-fg">Source health</h2>
        <p className="mb-3 text-sm text-fg-muted">From <span className="font-mono text-xs">GET /analytics/source-health</span> — request/error counts the server has recorded, not a live probe.</p>
        {health.isLoading ? <SkeletonTable rows={5} cols={5} /> : health.error ? (
          <EmptyState title="Source health could not be loaded" description={errMsg(health.error)} />
        ) : (
          <Table<SourceHealthRow> rows={health.data ?? []} rowKey={(r) => r.sourceId} empty="No source-health rows recorded yet." columns={[
            { key: 'source', header: 'Source', render: (r) => <span className="font-mono text-xs">{r.sourceId}</span> },
            { key: 'requests', header: 'Requests', align: 'right', render: (r) => r.requests },
            { key: 'errors', header: 'Errors', align: 'right', render: (r) => r.errors },
            { key: 'avg', header: 'Avg ms', align: 'right', render: (r) => <span className="font-mono text-xs">{Math.round(r.avgMs)}</span> },
            { key: 'lastOk', header: 'Last OK', render: (r) => <span className="text-xs text-fg-muted">{r.lastOkAt ?? '—'}</span> },
            { key: 'lastError', header: 'Last error', render: (r) => <span className="text-xs text-danger">{r.lastError ?? '—'}</span> },
          ]} />
        )}
      </section>
    </Page>
  );
}
