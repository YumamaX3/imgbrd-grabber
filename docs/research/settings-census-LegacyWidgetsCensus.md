## 🌿 The Vine — the legacy Qt settings surface

One subject: `repo/src/gui/src`. The settings live almost entirely in **one** dialog (`options-window`, 2054 lines, ~400 widgets), with the smaller dialogs either reusing its keys or carrying none of their own. Read to the root before naming anything; every row below is cited.

Key scoping: `settings->beginGroup(...)` prefixes are shown inline (`Group/key`). Defaults are what the init `value(key, default)` call passes.

### options-window.cpp + options-window.ui (the settings dialog)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| language | enum | "English" | options-window.cpp:85 (read), 1723 (write) |
| useSystemLocale | bool | true | options-window.cpp:1722, 1724; start-window.cpp:105 |
| whitelistedtags | text | "" | options-window.cpp:86, 1275 |
| add | text | "" | options-window.cpp:87, 1276 |
| globalPostFilter | text | "" | options-window.cpp:88, 1277 |
| globalPostFilterExplicit | bool | false | options-window.cpp:89, 1278 |
| whitelist_download | enum (never/image/page) | "image" | options-window.cpp:91, 1280 |
| start | enum (none/loadfirst/restore) | "restore" | options-window.cpp:93, 1298 |
| hidefavorites | int | 20 | options-window.cpp:94, 1299 |
| autodownload | bool | false | options-window.cpp:95, 1300 |
| hideblacklisted | bool | false | options-window.cpp:96, 1301 |
| showtagwarning | bool | true | options-window.cpp:97, 1302 |
| showwarnings | bool | true | options-window.cpp:98, 1303 |
| showFilteredImagesCount | bool | true | options-window.cpp:99, 1304 |
| getunloadedpages | bool | false | options-window.cpp:100, 1305 |
| invertToggle | bool | false | options-window.cpp:101, 1306 |
| confirm_close | bool | true | options-window.cpp:102, 1307 |
| send_usage_data | bool | true | options-window.cpp:103, 1308 |
| check_for_updates | enum (seconds) | 86400 | options-window.cpp:105, 1310 |
| tempPathOverride | path | "" | options-window.cpp:106, 1311 |
| limit | int | 20 | options-window.cpp:108, 1282 |
| columns | int | 1 | options-window.cpp:109, 1283 |
| source_1 | enum (xml/json/regex/rss) | "xml" | options-window.cpp:111, 1285 |
| source_2 | enum | "json" | options-window.cpp:112, 1286 |
| source_3 | enum | "regex" | options-window.cpp:113, 1287 |
| source_4 | enum | "rss" | options-window.cpp:114, 1288 |
| tagsautoadd | int | 10 | options-window.cpp:115, 1289 |
| useQtUserAgent | bool | true | options-window.cpp:117, 1290 |
| userAgent | text | "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0" | options-window.cpp:122, 1291 |
| extensionRotationStatic | list | jpg, png, gif, jpeg, webm, swf, mp4 | options-window.cpp:123, 1293 |
| extensionRotationAnimated | list | mp4, webm, gif, jpg, png, jpeg, swf | options-window.cpp:124, 1294 |
| extensionRotationVideo | list | mp4, webm | options-window.cpp:125, 1295 |
| Sources/Types | enum (text/icon/both/hide) | "icon" | options-window.cpp:132, 1328 |
| Sources/Letters | int | 3 | options-window.cpp:133-134, 1330 |
| preloadAllTabs | bool | false | options-window.cpp:136, 1331 |
| favorites_display | enum (ind/in/id/nd/i/n/d) | "ind" | options-window.cpp:139, 1335 |
| keyAcceptDialog | key | Ctrl+Y | options-window.cpp:141, 1339 |
| keyDeclineDialog | key | Ctrl+N | options-window.cpp:142, 1340 |
| lastDirBackup | path | "" | options-window.cpp:1068, 1089, 1077, 1095 |
| Log/show | bool | true | options-window.cpp:265, 1344 |
| warnblacklisted | bool | true | options-window.cpp:270, 1353 |
| downloadblacklist | bool | false | options-window.cpp:271, 1354 |
| ignoredtags | text | "" | options-window.cpp:275 |
| Monitoring/startupDelay | int | 0 | options-window.cpp:280, 1362 |
| Monitoring/emptySources | bool | false | options-window.cpp:281, 1363 |
| Monitoring/defaultInterval | int (min) | 1440 (86400 s) | options-window.cpp:282, 1364 |
| Monitoring/defaultDelay | int (min) | 0 | options-window.cpp:283, 1365 |
| Monitoring/defaultNotificationEnabled | bool | true | options-window.cpp:284, 1366 |
| Monitoring/defaultDownloadEnabled | bool | true | options-window.cpp:285, 1367 |
| Monitoring/enableTray | bool | false | options-window.cpp:286, 1368 |
| Monitoring/minimizeToTray | bool | false | options-window.cpp:287, 1369 |
| Monitoring/closeToTray | bool | false | options-window.cpp:288, 1370 |
| resizeInsteadOfCropping | bool | true | options-window.cpp:291, 1373 |
| thumbnailUpscale | int (%) | 1.0 | options-window.cpp:292, 1374 |
| thumbnailSmartSize | bool | true | options-window.cpp:293, 1375 |
| autocompletion | bool | true | options-window.cpp:294, 1376 |
| useregexfortags | bool | true | options-window.cpp:295, 1377 |
| infiniteScroll | enum (disabled/button/scroll) | "disabled" | options-window.cpp:297, 1379 |
| infiniteScrollRememberPage | bool | false | options-window.cpp:298, 1380 |
| Interface/scaleFontSize | bool | true | options-window.cpp:299, 1269 |
| Interface/previewVideoIndicator | bool | false | options-window.cpp:300, 1381 |
| ImageSize/maxWidth | int | 1000 | options-window.cpp:304, 1528 |
| ImageSize/maxWidthEnabled | bool | false | options-window.cpp:305, 1529 |
| ImageSize/maxHeight | int | 1000 | options-window.cpp:306, 1530 |
| ImageSize/maxHeightEnabled | bool | false | options-window.cpp:307, 1531 |
| Batch/end | enum | 0 | options-window.cpp:318, 1383 |
| theme | enum | "Default" | options-window.cpp:413, 1267 |
| baseStyle | enum | windowsvista | options-window.cpp:419, 1273 |
| Viewer/singleWindow | bool | false | options-window.cpp:421, 1545 |
| tagsposition | enum (top/left/auto) | "top" | options-window.cpp:423, 1547 |
| preload | int | 0 | options-window.cpp:424, 1548 |
| slideshow | int | 0 | options-window.cpp:425, 1549 |
| resultsScrollArea | bool | true | options-window.cpp:442, 1566 |
| resultsFixedWidthLayout | bool | false | options-window.cpp:443, 1567 |
| imageCloseMiddleClick | bool | true | options-window.cpp:444, 1568 |
| imageNavigateScroll | bool | true | options-window.cpp:445, 1569 |
| Viewer/showTagCount | bool | false | options-window.cpp:446, 1570 |
| Viewer/viewSamples | bool | false | options-window.cpp:447, 1571 |
| Viewer/scaleUp | bool | false | options-window.cpp:448, 1572 |
| Viewer/useVideoPlayer | bool | true | options-window.cpp:449, 1573 |
| Viewer/showVideoPlayerControls | bool | true | options-window.cpp:450, 1574 |
| Viewer/showGifPlayerControls | bool | true | options-window.cpp:451, 1575 |
| Viewer/tagOrder | enum (type/name/count) | "type" | options-window.cpp:453, 1577 |
| imagePositionImageV | enum (top/center/bottom) | "center" | options-window.cpp:456, 1580 |
| imagePositionImageH | enum (left/center/right) | "left" | options-window.cpp:457, 1581 |
| imagePositionAnimationV | enum | "center" | options-window.cpp:458, 1582 |
| imagePositionAnimationH | enum | "left" | options-window.cpp:459, 1583 |
| imagePositionVideoV | enum | "center" | options-window.cpp:460, 1584 |
| imagePositionVideoH | enum | "left" | options-window.cpp:461, 1585 |
| imageBackgroundColor | color | "" | options-window.cpp:462, 1586 |
| Viewer/rememberDrawer | bool | true | options-window.cpp:464, 1588 |
| Viewer/rememberGeometry | bool | true | options-window.cpp:465, 1589 |
| Viewer/allButtons | serialized list | — | options-window.cpp:2003 |
| Viewer/activeButtons | serialized list | — | options-window.cpp:2013 |
| Main/Shortcuts/keyQuit | key | Ctrl+Q | options-window.cpp:427, 1552 |
| Main/Shortcuts/keyFocusSearch | key | Ctrl+L | options-window.cpp:428, 1553 |
| Main/Shortcuts/keyCloseTab | key | Ctrl+W | options-window.cpp:429, 1554 |
| Main/Shortcuts/keyNewTab | key | Ctrl+T | options-window.cpp:430, 1555 |
| Main/Shortcuts/keyPrevTab | key | Ctrl+PageDown | options-window.cpp:431, 1556 |
| Main/Shortcuts/keyNextTab | key | Ctrl+PageUp | options-window.cpp:432, 1557 |
| Main/Shortcuts/keyFirstPage | key | Ctrl+Home | options-window.cpp:433, 1558 |
| Main/Shortcuts/keyPreviousPage | key | Ctrl+Left | options-window.cpp:434, 1559 |
| Main/Shortcuts/keyNextPage | key | Ctrl+Right | options-window.cpp:435, 1560 |
| Main/Shortcuts/keyLastPage | key | Ctrl+End | options-window.cpp:436, 1561 |
| Main/Shortcuts/keyBrowseSave | key | Ctrl+O | options-window.cpp:437, 1562 |
| Main/Shortcuts/keyFavoritesBack | key | Escape | options-window.cpp:438, 1563 |
| Viewer/Shortcuts/keyQuit | key | Escape | options-window.cpp:467, 1596 |
| Viewer/Shortcuts/keyPrev | key | Left | options-window.cpp:468, 1597 |
| Viewer/Shortcuts/keyNext | key | Right | options-window.cpp:469, 1598 |
| Viewer/Shortcuts/keyDetails | key | D | options-window.cpp:470, 1599 |
| Viewer/Shortcuts/keySaveAs | key | Ctrl+Shift+S | options-window.cpp:471, 1600 |
| Viewer/Shortcuts/keySave | key | Ctrl+S | options-window.cpp:472, 1601 |
| Viewer/Shortcuts/keySaveNQuit | key | Ctrl+W | options-window.cpp:473, 1602 |
| Viewer/Shortcuts/keyOpen | key | Ctrl+O | options-window.cpp:474, 1603 |
| Viewer/Shortcuts/keySaveFav | key | Ctrl+Alt+S | options-window.cpp:475, 1604 |
| Viewer/Shortcuts/keySaveNQuitFav | key | Ctrl+Alt+W | options-window.cpp:476, 1605 |
| Viewer/Shortcuts/keyOpenFav | key | Ctrl+Alt+O | options-window.cpp:477, 1606 |
| Viewer/Shortcuts/keyToggleSlideshow | key | Space | options-window.cpp:478, 1607 |
| Viewer/Shortcuts/keyToggleFullscreen | key | F11 | options-window.cpp:479, 1608 |
| Viewer/Shortcuts/keyDataToClipboard | key | Ctrl+Shift+C | options-window.cpp:480, 1609 |
| Viewer/Shortcuts/keyOpenInBrowser | key | (none) | options-window.cpp:481, 1610 |
| Coloring/Colors/{artists,circles,copyrights,characters,species,metas,models,generals,favorites,keptForLater,blacklisteds,ignoreds} | color ×12 | #aa0000, #55bbff, #aa00aa, #00aa00, #ee6600, #ee6600, #00aaff, #000000, #ffaaff, #aaaa00, #444444, #777777 | options-window.cpp:493-504, 1615-1626 |
| Coloring/Fonts/{same 12 names} | text (font) ×12 | system default | options-window.cpp:507-518, 1629-1640 |
| Coloring/Borders/favorites | color | #ffaaff | options-window.cpp:521, 1643 |
| Coloring/Borders/blacklisteds | color | #444444 | options-window.cpp:522, 1644 |
| Margins/main | int | 10 | options-window.cpp:527, 1649 |
| Margins/horizontal | int | 6 | options-window.cpp:528, 1650 |
| Margins/vertical | int | 6 | options-window.cpp:529, 1651 |
| serverBorder | int | 0 | options-window.cpp:531, 1653 |
| serverBorderColor | color | #000000 | options-window.cpp:532, 1654 |
| borders | int | 3 | options-window.cpp:533, 1655 |
| Proxy/use | bool | false | options-window.cpp:536, 1658 |
| Proxy/useSystem | bool | false | options-window.cpp:537, 1659 |
| Proxy/type | enum (http/socks5) | "http" | options-window.cpp:539, 1661 |
| Proxy/hostName | text | "" | options-window.cpp:541, 1664-1667 |
| Proxy/port | int | 0 | options-window.cpp:542, 1665-1668 |
| Proxy/user | text | "" | options-window.cpp:543, 1670 |
| Proxy/password | text (secret) | "" | options-window.cpp:544, 1671 |
| Exec/tag_before | text | "" | options-window.cpp:548, 1675 |
| Exec/image | text | "" | options-window.cpp:549, 1676 |
| Exec/tag_after | text | "" (falls back to Exec/tag) | options-window.cpp:550, 1677 |
| Exec/dry_run | bool | false | options-window.cpp:551, 1678 |
| Exec/timeout | int (s) | 30 | options-window.cpp:552, 1679 |
| Exec/SQL/driver | enum | "QMYSQL" | options-window.cpp:555, 1681 |
| Exec/SQL/host | text | "" | options-window.cpp:556, 1682 |
| Exec/SQL/user | text | "" | options-window.cpp:557, 1683 |
| Exec/SQL/password | text (secret) | "" | options-window.cpp:558, 1684 |
| Exec/SQL/database | text | "" | options-window.cpp:559, 1685 |
| Exec/SQL/before | text | "" | options-window.cpp:560, 1686 |
| Exec/SQL/tag_before | text | "" | options-window.cpp:561, 1687 |
| Exec/SQL/image | text | "" | options-window.cpp:562, 1688 |
| Exec/SQL/tag_after | text | "" (falls back to Exec/SQL/tag) | options-window.cpp:563, 1689 |
| Exec/SQL/after | text | "" | options-window.cpp:564, 1690 |
| Exec/SQL/dry_run | bool | false | options-window.cpp:565, 1691 |
| Save/automaticretries | int | 0 | options-window.cpp:328, 1385 |
| Save/downloadoriginals | bool | true | options-window.cpp:329, 1386 |
| Save/samplefallback | bool | true | options-window.cpp:330, 1387 |
| Save/replaceblanks | bool | false | options-window.cpp:331, 1388 |
| Save/keepDate | bool | true | options-window.cpp:332, 1389 |
| Save/headerDetection | bool | true | options-window.cpp:333, 1390 |
| Save/path_real | path | "" | options-window.cpp:334, 1395 |
| Save/path_favorites | path | "" | options-window.cpp:335, 1410 |
| Save/md5Duplicates | enum (save/copy/move/ignore/link/hardlink) | "save" | options-window.cpp:340, 1436 |
| Save/md5DuplicatesSameDir | enum | "save" | options-window.cpp:341, 1437 |
| Save/keepDeletedMd5 | bool | false | options-window.cpp:342, 1438 |
| Save/multiple_files | enum (copy/link/hardlink) | "copy" | options-window.cpp:346, 1441 |
| Save/filename_real | text | "" | options-window.cpp:358, 1444 |
| Save/filename_favorites | text | "" | options-window.cpp:359, 1445 |
| Save/separator | text | " " | options-window.cpp:360, 1391 |
| Save/noJpeg | bool | true | options-window.cpp:361, 1392 |
| Save/limit | int | 0 | options-window.cpp:391, 1516 |
| Save/simultaneous | int | 1 | options-window.cpp:392, 1517 |
| Save/path | path | — | options-window.cpp:1394 |
| Save/filename | text | — | options-window.cpp:1443 |
| Save/FFmpegRemuxWebmToMp4 | bool | false | options-window.cpp:179, 1452 |
| Save/FFmpegConvertWebmToMp4 | bool | false | options-window.cpp:180, 1453 |
| Save/FFmpegConvertOverwrite | bool | true | options-window.cpp:181, 1454 |
| Save/FFmpegConvertTimeout | int (ms) | 30000 | options-window.cpp:182, 1455 |
| Save/ImageConversionOverwrite | bool | true | options-window.cpp:185, 1458 |
| Save/ImageConversionTimeout | int (ms) | 30000 | options-window.cpp:186, 1459 |
| Save/ImageConversionBackend | enum (ImageMagick/FFmpeg) | "ImageMagick" | options-window.cpp:191 |
| Save/ImageConversion/{from}/to | text | "" (per entry) | options-window.cpp:190, 1467 |
| Save/ImageConversion/{from}/backend | enum | Save/ImageConversionBackend | options-window.cpp:191, 1468 |
| Save/ConvertUgoira | bool | false | options-window.cpp:214, 1476 |
| Save/ConvertUgoiraFormat | enum | "gif" | options-window.cpp:215, 1477 |
| Save/ConvertUgoiraDeleteOriginal | bool | false | options-window.cpp:216, 1478 |
| Save/ConvertUgoiraOverwrite | bool | true | options-window.cpp:217, 1479 |
| Save/ConvertUgoiraTimeout | int (ms) | 30000 | options-window.cpp:218, 1480 |
| Save/MetadataPropsysExtensions | text | "jpg jpeg mp4" | options-window.cpp:224, 1482 |
| Save/MetadataPropsysClear | bool | false | options-window.cpp:225, 1483 |
| Save/MetadataPropsys/{key} | text (per row) | — | options-window.cpp:1490-1491 |
| Save/MetadataExiftoolExtensions | text | "jpg jpeg png gif mp4" | options-window.cpp:249, 1497 |
| Save/MetadataExiftoolClear | bool | false | options-window.cpp:250, 1498 |
| Save/MetadataExiftoolKeepColorProfile | bool | true | options-window.cpp:251, 1499 |
| Save/MetadataExiftool/{key} | text (per row) | — | options-window.cpp:1506-1507 |
| Save/MetadataExiftoolSidecar | enum (no/on_error/both/only) | "on_error" | options-window.cpp:260, 1513 |
| Save/MetadataExiftoolSidecarNoExtension | bool | false | options-window.cpp:261, 1514 |

### token-settings-widget.cpp (one widget per token type)

`<name>` ∈ general, artist, copyright, character, model, photo_set, species, meta, lore, contributor (options-window.cpp:379-388).

| Setting | Type | Default | Defined at |
|-|-|-|-|
| `<name>_empty` | text | "" / "anonymous" / "misc" / "unknown" / "none" | token-settings-widget.cpp:12, 49 |
| `<name>_sort` | enum | "original" | token-settings-widget.cpp:13, 50 |
| `<name>_useall` | bool | — | token-settings-widget.cpp:51 |
| `<name>_multiple_limit` | int | 1 | token-settings-widget.cpp:14, 52 |
| `<name>_multiple_keepN` | int | 1 | token-settings-widget.cpp:15, 53 |
| `<name>_multiple_keepNThenAdd_keep` | int | 1 | token-settings-widget.cpp:16, 54 |
| `<name>_multiple_keepNThenAdd_add` | text | " (+ %count%)" | token-settings-widget.cpp:17, 55 |
| `<name>_sep` | text | " " / "+" | token-settings-widget.cpp:18, 56 |
| `<name>_value` | text | "" / "multiple artists" / "crossover" / "group" / "multiple" / "none" | token-settings-widget.cpp:19, 57 |
| `<name>_multiple` | enum | "keepAll" | token-settings-widget.cpp:21, 71 |
| `<name>_useshorter` | bool | true | token-settings-widget.cpp:36, 74 |

### docks/settings-dock.cpp (quick settings dock)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Save/path (completer) | path | — | settings-dock.cpp:22, 109 |
| Save/path_real | path | "" | settings-dock.cpp:56, 84 |
| Save/filename_real | text | "" | settings-dock.cpp:57, 85 |
| Save/filename | text | "" | settings-dock.cpp:110 |

All four are the same keys as the options-window Save group; no new keys.

### settings/start-window.cpp (first-run window)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Save/filename | text | "" | start-window.cpp:79 |
| Save/filename_real | text | "" | start-window.cpp:80 |
| Save/path | path | "" | start-window.cpp:84 |
| Save/path_real | path | "" | start-window.cpp:85 |
| language | enum | "English" | start-window.cpp:103-104 |
| useSystemLocale | bool | true | start-window.cpp:105 |

All reused keys; no new ones.

### custom-buttons/settings.cpp and settings.h

No QSettings keys. `ButtonSettings` is a value struct (`type`, `name`, `position`, `relativeWidth`, `states`, `isEnabled`, `isInDrawer`) serialized by `operator<<`/`operator>>` (settings.cpp:7-32) and persisted whole under `Viewer/allButtons` / `Viewer/activeButtons` (options-window.cpp:2003, 2013). Its `// QSettings serialization` comment is at settings.h:31.

### The sub-dialogs that carry no keys of their own

| Section | Evidence |
|-|-|
| filename-window.cpp | only `#include "settings/filename-window.h"` (line 1); values flow via constructor/`validated`, not QSettings |
| custom-window.cpp | no settings access — emits `validated(name, tags)` consumed by options-window.cpp:643 |
| condition-window.cpp | no settings access — emits `validated(condition, filename, folder)` consumed by options-window.cpp:653 |
| log-window.cpp | reads external log files via `getExternalLogFiles(m_profile->getSettings())` (line 16); no keys of its own |
| source-registry-window.cpp | only the include (line 1); registry rows live in the source-registry XML, not QSettings |
| web-service-window.cpp | only the include (line 1); entries are saved under `WebServices/*` by options-window.cpp:1538-1540 (`name`, `url`, `order`) |

TOTAL: 230 distinct settings (219 individual QSettings keys in options-window, plus 11 parameterized `<name>_*` key families in token-settings-widget; the WebServices `name`/`url`/`order` and per-entry `Save/ImageConversion/*` rows are folded into those families/counts above).

The count is my own, taken this turn from the greps and reads cited: `value("` / `setValue("` sweep across `src/gui/src/settings`, `docks`, `custom-buttons`. A brief that says six where the bed holds four gets corrected before I take a step into it. 🌺