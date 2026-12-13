## 🌿 The Vine — repo/src/lib (repo/src/app does not exist in this checkout)

`repo/src/app` is absent from this tree (`repo/src/` holds tests, sites, lib, languages, gui, gui-qml, e2e, crash-reporter, cmake, cli). The settings surface in lib is not a key registry but reads/writes through `QSettings`/`MixedSettings` (`mixed-settings.cpp:28,39`); keys below are every distinct literal key reached from `repo/src/lib/src`, with dynamic families counted once.

| Setting | Type | Default | Defined at |
|-|-|-|-|
| extensionRotationStatic | list | jpg,png,gif,jpeg,webm,swf,mp4 | image.cpp:295 |
| extensionRotationAnimated | list | mp4,webm,gif,jpg,png,jpeg,swf | image.cpp:294 |
| extensionRotationVideo | list | mp4,webm | image.cpp:292 |
| ignoredtags | text | "" | profile.cpp:77 (r), :430 (w) |
| sourceRegistries | list | "" | profile.cpp:105 (r), :589 (w) |
| blacklistedtags | text | "" | profile.cpp:205 |
| tempPathOverride | path | "" | profile.cpp:316 |
| tagsautoadd | int | 10 | profile.cpp:476 |
| limit | int | 20 (monitoring), 0 (Save) | monitoring-center.cpp:61; filename.cpp:249 |
| packing_enable | bool | true | batch-downloader.cpp:111; downloader.cpp:175 |
| packing_size | int | 1000 | batch-downloader.cpp:112; downloader.cpp:176 |
| downloadblacklist | bool | false | download-query-group.cpp:15 |
| md5_flush_interval | int | 1000 | md5-database-text.cpp:18 |
| added_tags | text | "" | page.cpp:22 |
| removed_tags | text | "" | page.cpp:27 |
| name | text | url | site.cpp:68 |
| source_1 | enum | "xml" | site.cpp:79 |
| source_2 | enum | "json" | site.cpp:80 |
| source_3 | enum | "regex" | site.cpp:81 |
| source_4 | enum | "rss" | site.cpp:82 |
| cookies | list | "" | site.cpp:134 |
| userAgent | text | Mozilla/5.0 … Firefox/153.0 | site.cpp:166 |
| useQtUserAgent | bool | defaultUseQtUserAgent | site.cpp:172 |
| userAgentID | text (uuid) | generated | site.cpp:187 (w), :189 (r) |
| ssl | bool | false | site.cpp:261,:358,:448; page-api.cpp:193 |
| ssl_never_correct | bool | false | page-api.cpp:195 |
| referer | enum | "none" | site.cpp:269 |
| referer_\<ref\> | enum | per-ref default | site.cpp:267 |
| headers | map | empty | site.cpp:323 |
| Viewer/viewSamples | bool | false | image.cpp:1016 |
| Viewer/tagOrder | enum | "type" | image.cpp:1115 |
| History/MaxSearchCount | int | 100 | history.cpp:14 |
| Monitoring/defaultInterval | int | 86400 | monitor.cpp:14 |
| Monitoring/defaultDownloadEnabled | bool | true | monitor.cpp:14 |
| Monitoring/defaultNotificationEnabled | bool | true | monitor.cpp:14 |
| Monitoring/defaultDelay | int | 0 | monitor.cpp:14 |
| Monitoring/startupDelay | int | 0 | monitoring-center.cpp:31 |
| download/simultaneous | int | 10 | site.cpp:156 |
| download/throttle_page | int | 1 | site.cpp:157 |
| download/throttle_image | int | 1 | site.cpp:158 |
| download/throttle_thumbnail | int | 0 | site.cpp:159 |
| download/throttle_details | int | 1 | site.cpp:160 |
| download/throttle_retry | int | 60 | site.cpp:161 |
| login/type | enum | "url" | site.cpp:118 |
| sources/usedefault | bool | true | site.cpp:91 |
| sources/source_\<N\> | enum | def | site.cpp:94 |
| Headers/User-Agent | text | "" | site.cpp:164, :328 |
| ignore/always | int | 0 | page-api.cpp:353 |
| ignore/alt | int | 0 | page-api.cpp:355 |
| ignore/1 | int | 0 | page-api.cpp:358 |
| WebServices/\<group\>/order | int | 0 | reverse-search-loader.cpp:31 |
| WebServices/\<group\>/name | text | "" | reverse-search-loader.cpp:32 |
| WebServices/\<group\>/url | text | "" | reverse-search-loader.cpp:32 |
| Exec/timeout | int | 30 | commands.cpp:20 |
| Exec/dry_run | bool | false | commands.cpp:21 |
| Exec/tag_before | text | "" | commands.cpp:22 |
| Exec/image | text | "" | commands.cpp:23 |
| Exec/tag_after | text | Exec/tag | commands.cpp:24 |
| Exec/tag | text | "" | commands.cpp:24 |
| Exec/SQL/before | text | "" | commands.cpp:26 |
| Exec/SQL/tag_before | text | "" | commands.cpp:27 |
| Exec/SQL/image | text | "" | commands.cpp:28 |
| Exec/SQL/tag_after | text | Exec/SQL/tag | commands.cpp:29 |
| Exec/SQL/tag | text | "" | commands.cpp:29 |
| Exec/SQL/after | text | "" | commands.cpp:30 |
| Exec/SQL/driver | enum | "QMYSQL" | commands.cpp:33 |
| Exec/SQL/host | text | "" | commands.cpp:34 |
| Exec/SQL/user | text | "" | commands.cpp:35 |
| Exec/SQL/password | text (secret) | "" | commands.cpp:36 |
| Exec/SQL/database | text | "" | commands.cpp:37 |
| Exec/SQL/dry_run | bool | false | commands.cpp:38 |
| auth/pseudo | text | "" | auth-hash-field.cpp:15; oauth2-login.cpp:60 |
| auth/password | text (secret) | "" | auth-hash-field.cpp:16; oauth2-login.cpp:61 |
| auth/salt | text | "" | auth-hash-field.cpp:18 |
| auth/\<id\> | text | field default | auth-field.cpp:36 |
| auth/consumerKey | text | "" | oauth1-login.cpp:29; oauth2-login.cpp:105 |
| auth/consumerSecret | text (secret) | "" | oauth1-login.cpp:30; oauth2-login.cpp:106 |
| auth/accessToken | text (secret) | "" | oauth2-login.cpp:28,:472; oauth1-login.cpp:34,:78 |
| auth/accessTokenSecret | text (secret) | "" | oauth1-login.cpp:35,:79 |
| auth/refreshToken | text (secret) | "" | oauth2-login.cpp:29,:478 |
| auth/accessTokenExpiration | datetime | invalid | oauth2-login.cpp:30,:495 |
| auth/refreshTokenExpiration | datetime | invalid | oauth2-login.cpp:31,:501 |
| auth/\<passwordType\> | text | "" | http-basic-login.cpp:51 |
| Save/filename | text | "" | download-query-group.cpp:16; downloaded.cpp:56 |
| Save/path | path | "" | download-query-group.cpp:17; downloadable.cpp:55 |
| Save/simultaneous | int | 1 (clamped 1..10) | batch-downloader.cpp:150; filename.cpp:362 |
| Save/downloadoriginals | bool | true | image-downloader.cpp:62 |
| Save/ConvertUgoira | bool | false | image-downloader.cpp:97 |
| Save/samplefallback | bool | true | image-downloader.cpp:338 |
| Save/multiple_files | enum | "copy" | image-downloader.cpp:405 |
| ImageSize/maxWidthEnabled | bool | false | image-downloader.cpp:420 |
| ImageSize/maxHeightEnabled | bool | false | image-downloader.cpp:421 |
| ImageSize/maxWidth | int | 1000 | image-downloader.cpp:424 |
| ImageSize/maxHeight | int | 1000 | image-downloader.cpp:428 |
| Save/\<token\>_sort | enum | "original" | filename.cpp:48 |
| Save/\<token\>_empty | text | token emptyDefault | filename.cpp:54 |
| Save/\<token\>_multiple_limit | int | 1 | filename.cpp:55 |
| Save/\<token\>_multiple | enum | token whatToDoDefault | filename.cpp:56 |
| Save/\<token\>_multiple_keepN | int | 1 | filename.cpp:65 |
| Save/\<token\>_multiple_keepNThenAdd_keep | int | 1 | filename.cpp:68 |
| Save/\<token\>_multiple_keepNThenAdd_add | text | " (+ %count%)" | filename.cpp:69 |
| Save/\<token\>_sep | text | Save/separator | filename.cpp:74; filename-execution-visitor.cpp:320 |
| Save/separator | text | " " | filename.cpp:74; filename-visitor-javascript.cpp:56 |
| Save/\<token\>_value | text | token multipleDefault | filename.cpp:80 |
| Save/limit | int | 0 | filename.cpp:249 |
| Save/replaceblanks | bool | false | filename-execution-visitor.cpp:336; filename-visitor-javascript.cpp:37 |
| Save/keepDate | bool | true | image.cpp:800 |
| Save/headerDetection | bool | true | image.cpp:805 |
| Save/FFmpegRemuxWebmToMp4 | bool | false | image.cpp:838 |
| Save/FFmpegConvertWebmToMp4 | bool | false | image.cpp:839 |
| Save/FFmpegConvertOverwrite | bool | true | image.cpp:840 |
| Save/FFmpegConvertTimeout | int | 30000 | image.cpp:841 |
| Save/ImageConversion/\<EXT\>/to | enum | "" | image.cpp:854 |
| Save/ImageConversion/\<EXT\>/backend | enum | Save/ImageConversionBackend | image.cpp:856 |
| Save/ImageConversionBackend | enum | "ImageMagick" | image.cpp:856 |
| Save/ImageConversionOverwrite | bool | true | image.cpp:857 |
| Save/ConvertUgoiraTimeout | int | 30000 | image.cpp:858,:872 |
| Save/ConvertUgoiraFormat | enum | "gif" | image.cpp:869 |
| Save/ConvertUgoiraDeleteOriginal | bool | false | image.cpp:870 |
| Save/ConvertUgoiraOverwrite | bool | true | image.cpp:871 |
| Save/MetadataPropsysExtensions | list | "jpg jpeg mp4" | image.cpp:879 |
| Save/MetadataPropsysClear | bool | false | image.cpp:882 |
| Save/MetadataExiftoolExtensions | list | "jpg jpeg png gif mp4" | image.cpp:893 |
| Save/MetadataExiftoolClear | bool | false | image.cpp:916 |
| Save/MetadataExiftoolKeepColorProfile | bool | true | image.cpp:917 |
| Save/MetadataExiftoolSidecar | enum | "on_error" | image.cpp:918 |
| Save/MetadataExiftoolSidecarNoExtension | bool | false | image.cpp:919 |
| Save/copyright_useshorter | bool | true | image.cpp:1326 |
| Save/noJpeg | bool | true | image.cpp:1364 |
| Save/md5DuplicatesSameDir | enum | "save" | md5-database.cpp:36 |
| Save/md5Duplicates | enum | "save" | md5-database.cpp:45 |
| Save/keepDeletedMd5 | bool | false | md5-database.cpp:59,:93 |
| Save/Customs/\<key\> | text | "" | functions.cpp:169-172 |
| Save/MetadataPropsys/\<n\>/key | text | "" | functions.cpp:240-244 |
| Save/MetadataPropsys/\<n\>/value | text | "" | functions.cpp:240-244 |
| Save/MetadataExiftool/\<n\>/key | text | "" | functions.cpp:255-258 |
| Save/MetadataExiftool/\<n\>/value | text | "" | functions.cpp:255-258 |
| Save/artist_useall | bool | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/artist_value | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/artist_sep | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/character_useall | bool | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/character_value | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/character_sep | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/copyright_useall | bool | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/copyright_value | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/copyright_sep | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/artist_empty | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/character_empty | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/copyright_empty | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/blacklistedtags | text | (importer) | danbooru-downloader-importer.cpp:31-48,:77 |
| Save/downloadblacklist | bool | (importer) | danbooru-downloader-importer.cpp:71 (w) |
| Coloring/Borders/blacklisteds | color | "#000000" | image.cpp:1071 |
| Coloring/Borders/favorites | color | "#ffc0cb" | image.cpp:1080 |
| Coloring/Colors/\<key\> | color | per-type defaults | tag-stylist.cpp:34 |
| Coloring/Fonts/\<key\> | text (font) | "" | tag-stylist.cpp:35 |
| Coloring/Colors/favorites | color | "#ffaaff" | search-syntax-highlighter.cpp:47 |
| Coloring/Fonts/favorites | text (font) | "" | search-syntax-highlighter.cpp:48 |
| Coloring/Colors/keptForLater | color | "#aaaa00" | search-syntax-highlighter.cpp:53 |
| Coloring/Fonts/keptForLater | text (font) | "" | search-syntax-highlighter.cpp:54 |
| LogFiles/\<group\>/\<key\> | map (locationType int, uniquePath text, content text, suffix text) | — | functions.cpp:207-212,:226-232; image-downloader.cpp:140 |
| Filenames/\<n\>_cond | text | "" | functions.cpp:192 |
| Filenames/\<n\>_fn | text | "" | functions.cpp:193 |
| Filenames/\<n\>_dir | text | "" | functions.cpp:194 |
| save/path | path | "" | monitoring-center.cpp:118 |
| save/filename | text | "" | monitoring-center.cpp:122 |

**The witness.** `repo/src/e2e/resources/settings.json` is an e2e test fixture, not a QSettings file: top-level `search: ["solo", 2, 5]` and `sources: { <source>: { search, apis: { <type>: ["", -1, perPage, pageLimit] } } }` (e.g. Danbooru json `["", -1, 5, -1]`). Its leaves are API probe expectations per source, so I have not counted them as app settings keys.

**One thing I would not hide:** the two lowercase keys (`save/path`, `save/filename`, monitoring-center.cpp:118,122) and the root `downloadblacklist` beside the importer's `Save/downloadblacklist` are distinct QSettings keys that differ only by case or group from their near-twins. Each is listed separately because the registry is case- and group-sensitive.

TOTAL: 165 distinct settings