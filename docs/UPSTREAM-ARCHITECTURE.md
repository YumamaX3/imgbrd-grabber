# Upstream Architecture — Imgbrd-Grabber

Measured from source at `Bionus/imgbrd-grabber` @ `c0414fb5` (`v7.14.0-6-gc0414fb5`), 2026-12-13.

## 1. What the original application does

A cross-platform desktop (Qt) booru/imageboard downloader: it searches many imageboard
sites at once, normalizes their heterogeneous APIs into one image model, renders the
results in a GUI, and downloads selected images into a local library with
template-driven filenames, metadata writing and MD5-based duplicate tracking.

Two GUI front-ends exist:

| Front-end | Location | Notes |
|---|---|---|
| Qt Widgets | `src/gui/` | The mature UI |
| Qt Quick / QML | `src/gui-qml/` | Newer UI experiment |

Plus a CLI front-end (`src/cli/`) and a crash reporter (`src/crash-reporter/`).

## 2. Internal components

```
src/
├── lib/                  # the engine, linked by every front-end
│   └── src/
│       ├── loader/       # loads site definitions (model.ts -> JS), queries them
│       ├── search/       # search-query parser (AST), format visitors
│       ├── downloader/   # queue, image/file downloaders, batch
│       ├── filename/     # filename template AST + visitors
│       ├── models/       # Image, Site, Profile, Favorite, Filter, history/...
│       ├── auth/         # cookie/oauth/basic authenticators
│       ├── login/        # per-site login flows (oauth, cookies, url)
│       ├── network/      # QNetworkAccessManager wrappers, proxies
│       ├── tags/         # tag databases, autocomplete
│       ├── monitoring/   # monitor store, scheduler
│       ├── source-importer / danbooru-downloader-importer
│       ├── external/     # exiftool, ffmpeg, imagemagick wrappers
│       ├── reverse-search/
│       ├── updater/
│       └── utils/
├── cli/                  # QCoreApplication CLI front-end
├── gui/, gui-qml/        # Qt front-ends
├── sites/                # 32 bundled site definitions (TypeScript)
└── tests/                # Catch2 tests
```

~400 `.cpp` / ~344 `.h` files in `src/`; 1746 files checked out in the repository.

## 3. How site (source) integrations work

Each site directory under `src/sites/<Name>/` contains:

- `model.ts` (some sources are plain `model.js`) — exports `source: ISource`.
- `icon.png`
- `sites.txt` (domains it matches)
- `supported.txt`, optional `resources/`, `model.spec.ts` tests.

The TypeScript is compiled to JavaScript and evaluated by Qt's QJSEngine inside
`src/lib/src/loader/`. The `ISource` contract (`src/sites/types.d.ts`) is the heart:

- `name`, `modifiers`, `tokens`, `forcedTokens`, `tagFormat`, `searchFormat`, `meta`.
- `auth` — named authentication methods (`url` form login, `session` POST login,
  `oauth1`, `oauth2`, `http`, `http-basic`, `cookies`, …) with fields
  (`pseudo`, `password`, hash fields with salt, API keys…), plus a post-login check
  (`cookie`, `redirect`, `max_page`).
- `apis` — one or more APIs per source (`JSON`, `XML`, `RSS`, `Regex`), each with:
  - `search.url(query, opts, previous)` → string URL or `IRequest` (GET/POST, headers, body)
  - `search.parse(src, statusCode)` → `IParsedSearch` (`images: IImage[]`, tags, page counts…)
  - `details`, `gallery`, `tagTypes`, `tags`, `check`, generic `endpoints`
  - `maxLimit`, `forcedLimit`, `parseInput`, `parseErrors`.

The JavaScript itself never performs HTTP. It only builds request descriptions and
parses response text; the C++ host executes the request through
`CustomNetworkAccessManager` and hands the body back. That is already a
host-controlled network boundary.

`IImage` is the normalized image record: identity, md5, tags, rating, score,
dimensions, file sizes, `file_url`/`sample_url`/`preview_url` or a `medias[]`
array, `page_url`, `created_at`, `tokens` for the filename engine, etc.

## 4. HTTP and authentication

- `src/lib/src/network/` wraps `QNetworkAccessManager` (`CustomNetworkAccessManager`),
  with cookies (`cookies.cpp`), proxy and header configuration.
- `src/lib/src/auth/` implements per-type authenticators; `login/` drives the flows.
- Credentials and cookies live in the Profile's configuration (`settings.ini`).

## 5. Search

`SearchQuery` + `SearchParser` (`src/lib/src/search/`) parse the user query into an
AST of tags, negations, meta-conditions (`rating:`, `date:`, numeric filters…),
OR groups and parentheses; `SearchFormatVisitor` maps the universal AST to each
source's own syntax using its `searchFormat`. The AST is also used for
blacklisting and filtering (`models/filtering/`).

## 6. Downloads

`src/lib/src/downloader/`: `DownloadQueue`, `ImageDownloader`, `FileDownloader`,
`BatchDownloader`, `DownloadQueryGroup/Image/Loader/Manager`. The queue is an
in-memory model with GUI progress; files are written through `SecureFile`, with
MD5 computation for dedup and external tools for conversion/metadata after save.

## 7. Filename generation

`src/lib/src/filename/` builds an AST from a template (`%md5%.%ext%`,
conditionals, JavaScript blocks) and evaluates it per image with visitors; tokens
can carry options (`:maxlength=`, `:unsafe`, `:underscores`, `:sort`, `:case=`,
`:separator=`, `:format=` for dates, `:timezone=`…). Documented in
`docs/docs/filename.md` and the generated site list.

## 8. Duplicates

MD5 of the downloaded file, compared against the library's saved MD5 list
(`settings.ini` `md5s` section and favorites). The GUI offers skip / download again.

## 9. Settings and state

`Profile` reads/writes an INI file (`settings.ini`) via `QSettings` holding sources,
auth, cookies, blacklists, favorites, monitors, and md5 records. No database.

## 10. Reuse assessment

| Component | Verdict | Why |
|---|---|---|
| `src/sites/*/model.ts` + `types.d.ts` | **Reuse as compatibility contract** | Years of per-site logic; it is the real value of the project |
| JS evaluation model (build request → host fetches → JS parses) | **Reuse the model, replace the runtime** | QJSEngine is GUI-stack-bound; a sandboxed Server-side JS runtime keeps semantics |
| Search AST/parser | **Reuse ideas; reimplement in TS** | C++ AST tied to Qt containers; grammar is documented in code and tests |
| Downloader queue | **Replace** | In-memory, GUI-coupled; the web platform needs a durable DB-backed queue |
| Filename AST/visitors | **Reuse token semantics; reimplement in TS** | Token catalogue and options are the compatibility contract |
| Qt models/Profile/QSettings | **Replace** | INI-file state; the web platform needs a real database |
| GUI / GUI-QML front-ends | **Replace** | Explicitly out of scope: a browser dashboard is the interface |
| CLI | **Not the target** | Headless engine already exists in spirit; the web API supersedes it |
| `external/` tool wrappers | **Reuse the tool choice** | exiftool/ffmpeg/imagemagick remain the right optional integrations |

## 11. Environment facts for Docker

The desktop build (`build.sh`) requires Qt 6 (Core, Network, Widgets, Quick…), a C++
compiler and CMake. It is not Docker-friendly as-is, and the deliverable forbids
shipping the GUI anyway. The reusable asset is the site-definition corpus and its
contract, not the Qt application.
