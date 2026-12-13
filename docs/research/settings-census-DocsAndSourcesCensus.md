## 🌿 The Vine

The requested documents were read whole, and the bundled source was walked to its roots. One note before the tables, because the brief expected something the bed does not hold: **`repo/sources/bundled/Danbooru (2.0)/resources/settings.xml` does not exist.** The resources dir holds only `tags.xml`, `tags.json`, `tags.html`, `search.json`, `search.xml`, `search.html`, `home.html`, `details.html`, and a repo-wide search for `settings.xml` returns nothing. The per-source settings schema lives instead in `danbooru.donmai.us/defaults.ini` and in the `settings.ini` keys the site layer reads (`site.cpp`, `page.cpp`, `page-api.cpp`). Both are tabled below.

Path keys: `D/` = `repo/docs/docs/`, `S/` = `repo/sources/bundled/Danbooru (2.0)/`, `L/` = `repo/src/lib/src/`.

## 🌺 D/configuration-files.md

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `cache/` | path (dir) | — | configuration-files.md § Files |
| `sites/` | path (dir) | — | configuration-files.md § Files |
| `themes/` | path (dir) | — | configuration-files.md § Files |
| `thumbs/` | path (dir) | — | configuration-files.md § Files |
| `webservices/` | path (dir) | — | configuration-files.md § Files |
| `blacklist.txt` | file (tag list) | — | configuration-files.md § Files |
| `commands.log` | file (log) | — | configuration-files.md § Files |
| `commands.sql` | file (log) | — | configuration-files.md § Files |
| `favorites.json` | file (JSON) | — | configuration-files.md § Files |
| `filenamehistory.txt` | file | — | configuration-files.md § Files |
| `history.json` | file (JSON) | — | configuration-files.md § Files |
| `ignore.txt` | file (tag list) | — | configuration-files.md § Files |
| `main.log` | file (log) | — | configuration-files.md § Files |
| `md5s.txt` | file (DB) | — | configuration-files.md § Files |
| `md5s.sqlite` | file (SQLite, beta) | — | configuration-files.md § Files |
| `monitors.json` | file (JSON) | — | configuration-files.md § Files |
| `restore.igl` | file | — | configuration-files.md § Files |
| `settings.ini` | file (QSettings INI) | — | configuration-files.md § Files |
| `tabs.json` | file (JSON) | — | configuration-files.md § Files |
| `viewitlater.txt` | file (tag list) | — | configuration-files.md § Files |
| `wordsc.txt` | file (word list) | — | configuration-files.md § Files |

The two settings-store rows are `settings.ini` (the Options-window settings) and, at the source level, `sites/` (per-site `settings.ini`). Every other row is a data file, not a key. Config root: Windows `C:\Users\%USERNAME%\AppData\Local\Bionus\Grabber`, Linux `$HOME/.config/Bionus/Grabber`.

## 🌿 D/cli.md

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `-c` / `--cli` | bool flag | off (GUI starts) | cli.md § Usage; `repo/src/cli/src/cli.cpp:110` |
| `-g` / `--gui` | bool flag | off | cli.md § Usage |
| `-h` / `--help` (`-?` on Windows) | bool flag | — | cli.md § Help; `cli.cpp:41` |
| `-s` / `--sources` | list (space-sep hosts) | — | cli.md § Sources; `cli.cpp:116` |
| `-t` / `--tags` | text | — | cli.md § Examples; `cli.cpp:115` |
| `-i` / `--perpage` | int | `20` | cli.md § Images per page; `cli.cpp:119` |
| `-p` / `--page` | int | `1` | cli.md § Basis examples; `cli.cpp:117` |
| `-m` / `--max` | int | unset (all) | cli.md § Images per page; `cli.cpp:118` |
| `-n` / `--no-duplicates` | bool flag | off | cli.md § Duplicates; `cli.cpp` (noDuplicatesOption) |
| `--return-count` | bool flag | off | cli.md § Count the number of images; `cli.cpp` |
| `--return-tags` | bool flag | off | cli.md § Get tags; `cli.cpp` |
| `--return-pure-tags` | bool flag | off | cli.md § Get tags list; `cli.cpp` |
| `--return-images` | bool flag | off | cli.md § Get images; `cli.cpp` |
| `--tm` / `--tags-min` | int | `0` | cli.md § Count filter; `cli.cpp:128` |
| `--tf` / `--tags-format` | text | `%tag\t%count\t%type` | cli.md § Tags format; `cli.cpp:129` |
| `USE_CLI` | build var | unset | cli.md § Usage |

Duplicate: `-i`, `-p`, `-m`, `--tags-format`, `--tags-min` are doc'd and programmatic. Doc-only: `-g`/`--gui` and `-t` appear only in cli.md prose/examples. The CLI parser also defines `-l/--location`, `-f/--filename`, `-u/--user`, `-w/--password`, `-b/--blacklist`, `-tb/--tags-blacklist`, `-r/--postfilter`, `-d/--debug`, `--ignore-error`, `--proxy`, `--no-login`, `-j/--json`, `--load-details`, `--get-details`, `--load-tag-database`, `--download` (`cli.cpp:120-160`) — code-only, not in cli.md.

## ✨ D/filename.md

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `ext` | token | — | filename.md § Available tokens; `L/filename/filename.cpp:330` |
| `artist` | token | — | same |
| `copyright` | token | — | same |
| `character` | token | — | same |
| `model` | token | — | same |
| `general` | token | — | same |
| `search` | token | — | same |
| `search_N` (`search_1`…) | token | — | same |
| `filename` | token | — | same |
| `rating` | token (`safe`/`questionable`/`explicit`/`unknown`) | — | same |
| `score` | token | — | same |
| `md5` | token | auto-generated | same |
| `id` | token | — | same |
| `website` | token | — | same |
| `websitename` | token | — | same |
| `height` | token | — | same |
| `width` | token | — | same |
| `mpixels` | token | — | filename.md only (not in `knownTokens`) |
| `author` | token | — | `filename.cpp:330` |
| `authorid` | token | — | same |
| `date` | token | `MM-dd-yyyy HH.mm` | filename.md § Dates; visitor default |
| `all` | token | — | `filename.cpp:330` |
| `allo` | token | — | same |
| `source` | token | — | same |
| `sources` | token | — | filename.md only (not in `knownTokens`) |
| `url_file` | token | — | `filename.cpp:330` |
| `url_original` | token | — | filename.md only |
| `url_sample` | token | — | filename.md only |
| `url_thumbnail` | token | — | filename.md only |
| `url_page` | token | — | `filename.cpp:330` |
| `count` | token (int) | batch counter | same |
| `num` | token (int) | name-collision counter | same |
| `position` | token (int) | starts at 1 | same |
| `old_directory` | token | — | same |
| `old_filename` | token (incl. ext) | — | same |
| `gallery.id` | token | — | filename.md § Gallery tokens |
| `gallery.name` | token | — | same |
| `current_date` | token (datetime) | now | `filename.cpp:136` |
| *custom tokens* | token (user-named) | — | filename.md § Custom tokens |
| `maxlength` | option (int) | unset | filename.md § Max length; `filename-execution-visitor.cpp:169` |
| `unsafe` | option (bool) | false | filename.md § Unsafe; `…visitor.cpp:328` |
| `underscores` | option (bool) | false | filename.md § Underscores; `…visitor.cpp:335` |
| `spaces` | option (bool) | false | filename.md § Spaces; `…visitor.cpp:336` |
| `escape` | option (bool) | false | filename.md § SQL escape; `…visitor.cpp:182` |
| `htmlescape` | option (bool) | false | filename.md § HTML escape; `…visitor.cpp:172` |
| `length` | option (int) | unset | filename.md § Numbers; `…visitor.cpp:193` |
| `precision` | option (int) | `6` | filename.md § Numbers; `…visitor.cpp:281` |
| `separator` | option (text) | `Save/separator` (`" "`) | filename.md § Lists; `…visitor.cpp:321` |
| `count` | option (bool) | false | filename.md § Lists; `…visitor.cpp:253` |
| `sort` | option (bool) | false | filename.md § Lists; `…visitor.cpp:289` |
| `case` | option (enum: lower/upper_first/upper/caps) | unset | filename.md § Lists; `…visitor.cpp:293` |
| `includenamespace` | option (bool) | false | filename.md § Tag lists; `…visitor.cpp:260` |
| `excludenamespace` | option (list) | empty | filename.md § Tag lists; `…visitor.cpp:269` |
| `ignorenamespace` | option (list) | empty | filename.md § Tag lists; `…visitor.cpp:264` |
| `format` | option (date pattern) | `MM-dd-yyyy HH.mm` | filename.md § Dates; `…visitor.cpp:220` |
| `timezone` | option (enum: `server`/`local`/IANA) | `server` | filename.md § Time zone; `…visitor.cpp:207` |
| `Save/replaceblanks` | bool | false | filename.md § Underscores (global setting); `…visitor.cpp:336` |
| `Save/Tags/Copyright` "use shortest if possible" | bool | unset | filename.md § Similar tags |
| ignored tags | tag-level list | empty | filename.md § Ignored tags |

Duplicates: the token rows share names with `knownTokens` (`filename.cpp:330`) and the option rows with the visitor's option handling. Doc-only: `mpixels`, `sources`, `url_original`, `url_sample`, `url_thumbnail` are documented but absent from `knownTokens`; `gallery.*` is handled by the `(?:gallery\.)?` regex at `filename.cpp:341`. Code-only options not in the doc: `raw` (`…visitor.cpp:328`).

## 🥀 S/Danbooru (2.0)

### defaults.ini (`S/danbooru.donmai.us/defaults.ini`)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `General/name` | text | `Danbooru` | defaults.ini:2 |
| `General/ssl` | bool | `true` | defaults.ini:3 (`ssl` also read at `L/models/site.cpp:261`) |
| `login/type` | enum | `url` | defaults.ini:6 (`site.cpp:118`) |
| `login/post\url` | text (path) | `/session` | defaults.ini:7 |
| `login/post\pseudo` | text (form field) | `name` | defaults.ini:8 |
| `login/post\password` | text (form field) | `password` | defaults.ini:9 |
| `login/post\cookie` | text (cookie) | `password_hash` | defaults.ini:10 |
| `Headers/User-Agent` | text | `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0 Grabber/%version% User/%userAgentID%` | defaults.ini:13 (`site.cpp:164`) |

### Per-source `settings.ini` keys (read by the site layer)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `name` | text | site URL | `L/models/site.cpp:68` |
| `ssl` | bool | `false` | `site.cpp:261`; `L/models/page-api.cpp:193` |
| `ssl_never_correct` | bool | `false` | `page-api.cpp:195` |
| `sources/usedefault` | bool | `true` | `site.cpp:91` |
| `sources/source_1` | text (api name) | `Xml` | `site.cpp:94` |
| `sources/source_2` | text | `Json` | `site.cpp:94` |
| `sources/source_3` | text | `Regex` | `site.cpp:94` |
| `sources/source_4` | text | `Rss` | `site.cpp:94` |
| `login/type` | enum (auth type) | `url` | `site.cpp:118` |
| `cookies` | list (cookie strings) | empty | `site.cpp:134` |
| `Headers/User-Agent` | text | global `userAgent` | `site.cpp:164` |
| `headers` | map (legacy) | empty | `site.cpp:308` |
| `Headers/*` | map (any header) | empty | `site.cpp:315` |
| `userAgentID` | text (UUID) | generated | `site.cpp:188` |
| `referer` | enum (`none`/`host`/`image`/`page`/`details`) | `none` | `site.cpp:267-269` |
| `referer_page` | enum | `page` | `site.cpp:267` |
| `referer_image` | enum | `details` | `site.cpp:267` |
| `referer_preview` | enum | `page` | `site.cpp:267` |
| `referer_details` | enum | `details` | `site.cpp:267` |
| `download/simultaneous` | int | `10` | `site.cpp:156` |
| `download/throttle_page` | int (s) | `1` | `site.cpp:157` |
| `download/throttle_image` | int (s) | `1` | `site.cpp:158` |
| `download/throttle_thumbnail` | int (s) | `0` | `site.cpp:159` |
| `download/throttle_details` | int (s) | `1` | `site.cpp:160` |
| `download/throttle_retry` | int (s) | `60` | `site.cpp:161` |
| `ignore/always` | int | `0` | `page-api.cpp:353` |
| `ignore/alt` | int | `0` | `page-api.cpp:355` |
| `ignore/1` | int | `0` | `page-api.cpp:358` |
| `added_tags` | text (space-sep) | empty | `L/models/page.cpp:22` |
| `removed_tags` | text (space-sep) | empty | `page.cpp:27` |
| `auth/pseudo` | text (login) | empty | `L/auth/auth-field.cpp:36` |
| `auth/password` | text (password) | empty | `auth-field.cpp:36`; `L/auth/auth-hash-field.cpp:16` |
| `auth/apiKey` (label `api_key`) | text (password) | empty | `auth-field.cpp:36`; Danbooru `model.ts` url auth field |
| `auth/salt` | text (password) | empty | `auth-hash-field.cpp:18` |
| `auth/consumerKey` | text (password) | empty | `L/login/oauth1-login.cpp:29`; `oauth2-login.cpp:105` |
| `auth/consumerSecret` | text (password) | empty | `oauth1-login.cpp:30` |
| `auth/accessToken` | text (password) | empty | `oauth1-login.cpp:34`; `oauth2-login.cpp:28` |
| `auth/accessTokenSecret` | text (password) | empty | `oauth1-login.cpp:35` |
| `auth/refreshToken` | text (password) | empty | `oauth2-login.cpp:29` |
| `auth/accessTokenExpiration` | datetime | empty | `oauth2-login.cpp:30` |
| `auth/refreshTokenExpiration` | datetime | empty | `oauth2-login.cpp:31` |

Duplicates: `ssl`, `login/type`, `Headers/User-Agent` appear in both defaults.ini and the site layer; the settings.ini value wins (MixedSettings order `site.cpp:66`). Doc-only: none here. Code-only, outside this source's scope: the Danbooru `model.ts` declares `auth.url` (`login`→`pseudo`, `api_key`→`apiKey`), `auth.session`, `auth.httpBasic`, and three APIs (`json`/`xml`/`html`) each `maxLimit: 200`; modifiers at `model.ts:31`.

## 🌱 TOTAL: 145 distinct settings

(21 configuration files + 16 CLI options + 59 filename tokens/options + 49 Danbooru source settings) 🌺💜