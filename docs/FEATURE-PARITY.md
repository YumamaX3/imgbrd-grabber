# Feature Parity Map

Every upstream capability, mapped to its web-platform successor. Status legend:
`ported` (behavior preserved), `extended` (preserved and improved), `replaced`
(upstream mechanism deliberately swapped), `planned` (designed, not yet built),
> **Honesty note:** statuses below are the sealed mapping (what each upstream
> feature maps to). Whether a row is actually implemented in this release is
> recorded in the final report and in the README's feature table, measured from
> the code and tests, never assumed from this document.

`dropped` (with reason).

Upstream reference: `v7.14.0-6-gc0414fb5`. The desktop GUI itself is not a feature
to port; its *workflows* are.

## Search

| Upstream | Successor | Status |
|---|---|---|
| Multi-site search in one query (`-s "a b"`) | Explore page, multi-source orchestrator | extended |
| Search syntax: tags, negation, OR, parens, meta (`rating:`, `date:`, numeric) | `@grabber/search-engine` parser preserving upstream grammar | ported |
| Per-source `searchFormat` mapping | `format.ts` visitor | ported |
| Blacklists / ignored tags | filter engine + Settings | extended |
| Favorites as search shortcuts | Favorites page | extended |
| Monitors (periodic searches) | Scheduler with executions history | extended |
| Search history | Search Sessions page | ported |
| Tag autocomplete | tag DB + Explore suggestions | ported |
| Pagination / next-page logic (`Grabber.pageUrl`) | paginator in orchestrator | ported |
| Download whole search pages / "download results" | batch enqueue from Explore selection | ported |

## Sources

| Upstream | Successor | Status |
|---|---|---|
| 31 bundled TS site models + 4 legacy JS | `sources/bundled`, executed natively in a sandbox | ported |
| Site folders with `model.ts`, `icon.png`, `sites.txt`, `supported.txt`, `resources/` | source-store manifest loader | ported |
| QJSEngine host bridge (`Grabber.*`) | sandbox bridge implementing the same helper surface | replaced (runtime) |
| Source update from registries | Source registries with sha256 verification, pinning, rollback | extended |
| Per-site auth (cookies, oauth, basic) | credentials store (encrypted), auth profiles | extended |
| Custom sites | Add/remove/edit custom sources in the UI | extended |
| Login window for website login | Browser-session cookie import + URL/form auth in-API | replaced |

## Downloads

| Upstream | Successor | Status |
|---|---|---|
| In-memory download queue | durable DB-backed job queue with leases | replaced |
| Batch downloads | batch enqueue with priority | ported |
| MD5-based duplicate check | md5 (compat) + sha256 + perceptual hash | extended |
| Skip/redownload duplicate policy | duplicate policies incl. copy/move/symlink/hardlink | extended |
| Download folder + per-source folders | multiple download profiles | extended |
| Conversion after download (ffmpeg/imagemagick) | async processing jobs, original never corrupted | ported |
| Metadata writing (exiftool) | metadata package + sidecars | ported |

## Filenames

| Upstream | Successor | Status |
|---|---|---|
| Token system `%md5%` `%ext%` `%artist%` … | filename engine with the same token catalogue | ported |
| Token options (`:maxlength=` `:unsafe` `:sort` `:case` …) | same options | ported |
| Conditionals `[...]` | conditional nodes | ported |
| JavaScript filename expressions | sandboxed JS nodes with timeout | ported |
| Custom tokens | custom token editor | extended |
| Filename preview | live preview against real image records | extended |

## Library

| Upstream | Successor | Status |
|---|---|---|
| Downloaded-image folders on disk | library index (sqlite) over folders | extended |
| Duplicate files view (MD5) | duplicate groups with wasted-bytes report | extended |
| Missing/broken file detection | reconciliation on rescan | extended |
| (none) | gallery, list view, fullscreen viewer, bulk rename/move/delete | extended |

## Configuration and state

| Upstream | Successor | Status |
|---|---|---|
| `settings.ini` (QSettings) | settings table (JSON), documented registry | replaced |
| CLI flags | REST API + CLI-compatible defaults documented | replaced (API) |
| Import from Danbooru Downloader | migration importer | ported |
| Backup/restore of settings | backup/restore facility | extended |
| Themes | web themes (dark/light + accent) | replaced |

## Explicitly dropped

| Upstream | Why |
|---|---|
| Qt desktop GUI and QML GUI | the deliverable is a browser interface, headless Docker |
| X11/VNC-style remote display (never existed) | forbidden by design |
| Windows URL protocol handler, crash reporter | desktop-shell integrations with no browser equivalent |
| Telemetry to upstream's endpoint | privacy; replaced by local analytics |
