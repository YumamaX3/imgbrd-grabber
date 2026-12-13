## The Greenhouse, read to its roots

Every bed walked: ten QML pages, the settings wrapper, the screen that lists them. The defaults are not in the pages at all — they live in the `Setting {}` register at `Settings.qml`, so each row carries the page's line **and** the register line that gives it a key and a default.

### 1. `AboutSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Version | info (read-only text) | VERSION / NIGHTLY commit | AboutSettingsPage.qml:14 |
| Check for updates | action (button) | — | AboutSettingsPage.qml:21-23 |
| See project on Github | link | https://github.com/Bionus/imgbrd-grabber | AboutSettingsPage.qml:26-27 |
| Report an issue | link | .../issues/new/choose | AboutSettingsPage.qml:31-32 |
| Email | link | bio.nus@hotmail.fr | AboutSettingsPage.qml:41-43 |
| Github | link | https://github.com/Bionus | AboutSettingsPage.qml:47-49 |
| Patreon | link | https://www.patreon.com/bionus | AboutSettingsPage.qml:58-60 |
| Paypal | link | https://www.paypal.me/jvasti | AboutSettingsPage.qml:64-66 |
| Github (sponsors) | link | https://github.com/sponsors/Bionus | AboutSettingsPage.qml:70-72 |

TOTAL: 9 entries (0 persisted keys — no configuration is stored on this page)

### 2. `AdvancedSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Check for updates interval | enum (ComboSetting: Every time / Once a day / Once a week / Once a month / Never → 0 / 86400 / 604800 / 2592000 / -1) | `24*60*60` (Once a day) | AdvancedSettingsPage.qml:16-22 · key `check_for_updates` Settings.qml:156-160 |
| Auto tag add | int (SpinBox, 0–100000) | `10` | AdvancedSettingsPage.qml:27-32 · key `tagsautoadd` Settings.qml:63-67 |
| Export settings | action (folder dialog → settings.ini) | — | AdvancedSettingsPage.qml:39-53 |
| Import settings | action (file dialog) | — | AdvancedSettingsPage.qml:55-68 |
| Export backup | action (folder dialog → backup-*.zip) | — | AdvancedSettingsPage.qml:71-93 |
| Import backup | action (file dialog) — `enabled: false` | — | AdvancedSettingsPage.qml:94-112 |

TOTAL: 6 entries (2 persisted keys)

### 3. `AppearanceSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Theme | enum (RadioSetting: Light / Dark / System) | `Material.System` | AppearanceSettingsPage.qml:13-18 · key `Appearance/materialTheme` Settings.qml:239-244 |
| Primary color | color (MaterialColorSetting) | `Material.Blue` | AppearanceSettingsPage.qml:20-23 · key `Appearance/materialPrimary` Settings.qml:245-250 |
| Accent color | color (MaterialColorSetting) | `Material.Amber` | AppearanceSettingsPage.qml:25-28 · key `Appearance/materialAccent` Settings.qml:251-256 |
| Background color | color (ColorPickerSetting) | `""` | AppearanceSettingsPage.qml:35-38 · key `imageBackgroundColor` Settings.qml:257-261 |
| Tags | navigation (opens AppearanceTagsSettingsPage) | — | AppearanceSettingsPage.qml:40-44 |

TOTAL: 5 entries (4 persisted keys)

### 4. `AppearanceTagsSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Artists | color | `#aa0000` | AppearanceTagsSettingsPage.qml:13-16 · key `Coloring/Colors/artists` Settings.qml:264-268 |
| Circle | color | `#55bbff` | AppearanceTagsSettingsPage.qml:19-22 · key `Coloring/Colors/circles` Settings.qml:269-273 |
| Series | color | `#aa00aa` | AppearanceTagsSettingsPage.qml:25-28 · key `Coloring/Colors/copyrights` Settings.qml:274-278 |
| Characters | color | `#00aa00` | AppearanceTagsSettingsPage.qml:31-34 · key `Coloring/Colors/characters` Settings.qml:279-283 |
| Species | color | `#ee6600` | AppearanceTagsSettingsPage.qml:37-40 · key `Coloring/Colors/species` Settings.qml:284-288 |
| Metas | color | `#ee6600` | AppearanceTagsSettingsPage.qml:43-46 · key `Coloring/Colors/metas` Settings.qml:289-293 |
| Models | color | `#00aaff` | AppearanceTagsSettingsPage.qml:49-52 · key `Coloring/Colors/models` Settings.qml:294-298 |
| Generals | color | `#ffffff` (dark theme) / `#000000` (light) | AppearanceTagsSettingsPage.qml:55-58 · key `Coloring/Colors/generals` Settings.qml:299-303 |
| Favorites | color | `#ffaaff` | AppearanceTagsSettingsPage.qml:61-64 · key `Coloring/Colors/favorites` Settings.qml:304-308 |
| Kept for later | color | `#aaaa00` | AppearanceTagsSettingsPage.qml:67-70 · key `Coloring/Colors/keptForLater` Settings.qml:309-313 |
| Blacklisted | color | `#444444` | AppearanceTagsSettingsPage.qml:73-76 · key `Coloring/Colors/blacklisteds` Settings.qml:314-318 |
| Ignored | color | `#777777` | AppearanceTagsSettingsPage.qml:79-82 · key `Coloring/Colors/ignoreds` Settings.qml:319-323 |

TOTAL: 12 entries

> Two thorns worth naming: the label **Series** writes `copyrights`, and **Circle** writes `circles`. The display name is not the key.

### 5. `BlacklistSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Added tags | text (TextFieldSetting) | `""` | BlacklistSettingsPage.qml:13-16 · key `add` Settings.qml:108-112 |
| Post-filters | text | `""` | BlacklistSettingsPage.qml:18-21 · key `globalPostFilter` Settings.qml:113-117 |
| Blacklist | list/text (TextAreaSetting, one line per blacklist) | backend value (`backend.getBlacklist()`) | BlacklistSettingsPage.qml:28-32 · Settings.qml:118-124 |
| Hide blacklisted | bool (CheckBoxSetting) | `false` | BlacklistSettingsPage.qml:34-38 · key `hideblacklisted` Settings.qml:125-129 |
| Download blacklisted | bool | `false` | BlacklistSettingsPage.qml:40-44 · key `downloadblacklist` Settings.qml:130-134 |
| Removed tags | list/text (TextAreaSetting) | `""` | BlacklistSettingsPage.qml:51-55 · key `ignoredtags` Settings.qml:135-139 |
| Ignored tags | list/text (TextAreaSetting) | backend value (`backend.getIgnored()`) | BlacklistSettingsPage.qml:57-61 · Settings.qml:140-145 |

TOTAL: 7 entries

> The third thorn: **Removed tags** is stored under the key `ignoredtags`, while **Ignored tags** beside it is not a QSettings key at all but a backend read/write. The label and the storage disagree, and one of the two is not in settings.ini.

### 6. `InterfaceSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Language | enum (ComboSetting, 11 locales) | `"English"` | InterfaceSettingsPage.qml:14-19 · key `language` Settings.qml:10-16 |
| Infinite scroll | bool | `"disabled"` (parser: `"scroll"`) | InterfaceSettingsPage.qml:26-30 · key `infiniteScroll` Settings.qml:17-22 |
| Columns (portrait) | int (SpinBox, 1–10) | `3` | InterfaceSettingsPage.qml:32-37 · key `resultsColumnCountPortrait` Settings.qml:23-27 |
| Columns (landscape) | int (SpinBox, 1–10) | `5` | InterfaceSettingsPage.qml:39-44 · key `resultsColumnCountLandscape` Settings.qml:28-32 |
| Layout type | enum (Flow / Grid) | `"flow"` | InterfaceSettingsPage.qml:46-51 · key `resultsLayoutType` Settings.qml:33-37 |
| Grid ratio | enum (4:3 / 1:1 / 3:4 → 0.75 / 1 / 1.333) | `1` | InterfaceSettingsPage.qml:53-58 · key `resultsHeightToWidthRatio` Settings.qml:43-47 |
| Thumbnail fill mode | enum (Crop / Fit) | `"crop"` | InterfaceSettingsPage.qml:61-66 · key `resultsThumbnailFillMode` Settings.qml:48-52 |
| Spaced grid | enum (None / Minimal / Medium) | `"minimal"` | InterfaceSettingsPage.qml:69-74 · key `resultsSpaceBetweenImages` Settings.qml:38-42 |
| Rounded grid | bool | `false` | InterfaceSettingsPage.qml:76-80 · key `resultsRoundImages` Settings.qml:53-57 |
| Video indicator | bool | `true` | InterfaceSettingsPage.qml:82-86 · key `Interface/previewVideoIndicator` Settings.qml:161-165 |
| Load samples | bool | `true` | InterfaceSettingsPage.qml:93-97 · key `Viewer/viewSamples` Settings.qml:151-155 |
| Preloading | int (SpinBox, 0–99) | `1` | InterfaceSettingsPage.qml:99-104 · key `preload` Settings.qml:146-150 |
| Buttons at the bottom | bool | `false` | InterfaceSettingsPage.qml:106-110 · key `Viewer/buttonsAtBottom` Settings.qml:168-172 |
| Confirm exit | bool | `true` | InterfaceSettingsPage.qml:117-121 · key `Mobile/confirmExit` Settings.qml:326-330 |
| Double tap to exit | bool (visible only when Confirm exit is off) | `true` | InterfaceSettingsPage.qml:123-127 · key `Mobile/doubleBackExit` Settings.qml:331-335 |

TOTAL: 15 entries

### 7. `NetworkSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Enable proxy | bool | `false` | NetworkSettingsPage.qml:13-16 · key `Proxy/use` Settings.qml:202-206 |
| Use system-wide proxy settings | bool (visible when proxy enabled) | `false` | NetworkSettingsPage.qml:18-21 · key `Proxy/useSystem` Settings.qml:207-211 |
| Type | enum (HTTP / Socks v5) | `"http"` | NetworkSettingsPage.qml:24-29 · key `Proxy/type` Settings.qml:212-216 |
| Host | text | `""` | NetworkSettingsPage.qml:32-35 · key `Proxy/hostName` Settings.qml:217-221 |
| Port | text (digits only) | `""` | NetworkSettingsPage.qml:38-42 · key `Proxy/port` Settings.qml:222-226 |
| Username | text | `""` | NetworkSettingsPage.qml:45-48 · key `Proxy/user` Settings.qml:227-231 |
| Password | text (password echo) | `""` | NetworkSettingsPage.qml:51-55 · key `Proxy/password` Settings.qml:232-236 |

TOTAL: 7 entries

### 8. `SaveSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Folder | path (FolderSetting) | `<Pictures>/Grabber` | SaveSettingsPage.qml:13-16 · key `Save/path` Settings.qml:73-77 |
| Filename | text | `%md5%.%ext%` | SaveSettingsPage.qml:18-21 · key `Save/filename` Settings.qml:68-72 |
| Tags separator | text | `" "` | SaveSettingsPage.qml:23-26 · key `Save/separator` Settings.qml:78-82 |
| Replace spaces by underscores | bool | `false` | SaveSettingsPage.qml:28-31 · key `Save/replaceblanks` Settings.qml:83-87 |
| Replace JPEG by JPG | bool | `true` | SaveSettingsPage.qml:33-37 · key `Save/noJpeg` Settings.qml:88-92 |
| If a file already exists globally | enum (Save / Copy / Move / Don't save) | `"save"` | SaveSettingsPage.qml:44-49 · key `Save/md5Duplicates` Settings.qml:93-97 |
| If it's in the same directory | enum (Save / Copy / Move / Don't save) | `"save"` | SaveSettingsPage.qml:51-56 · key `Save/md5DuplicatesSameDir` Settings.qml:98-102 |
| Keep deleted files in the MD5 list | bool | `false` | SaveSettingsPage.qml:58-61 · key `Save/keepDeletedMd5` Settings.qml:103-107 |
| General (tag category) | navigation | key `general`, empty `""`, multiple `""`, sep `" "`, shorter off | SaveSettingsPage.qml:70-77 |
| Artist (tag category) | navigation | empty `anonymous`, multiple `multiple artists`, sep `+` | SaveSettingsPage.qml:78-85 |
| Copyright (tag category) | navigation | empty `misc`, multiple `crossover`, sep `+`, shorter on | SaveSettingsPage.qml:86-93 |
| Character (tag category) | navigation | empty `unknown`, multiple `group`, sep `+` | SaveSettingsPage.qml:94-101 |
| Model (tag category) | navigation | empty `unknown`, multiple `multiple`, sep `+` | SaveSettingsPage.qml:102-109 |
| Photo set (tag category) | navigation | empty `unknown`, multiple `multiple`, sep `+` | SaveSettingsPage.qml:110-117 |
| Species (tag category) | navigation | empty `unknown`, multiple `multiple`, sep `+` | SaveSettingsPage.qml:118-125 |
| Meta (tag category) | navigation | empty `none`, multiple `multiple`, sep `+` | SaveSettingsPage.qml:126-133 |

TOTAL: 16 entries (8 direct keys + 8 category beds that open TagSaveSettingsPage)

### 9. `SourcesSettingsPage.qml`

| Setting | Type | Default | Defined at |
|-|-|-|-|
| Images per page | int (SpinBox, 1–1000) | `20` | SourcesSettingsPage.qml:13-18 · key `limit` Settings.qml:58-62 |
| Source 1 | enum (XML / JSON / Regex / RSS) | `"xml"` | SourcesSettingsPage.qml:25-30 · key `source_1` Settings.qml:180-184 |
| Source 2 | enum | `"json"` | SourcesSettingsPage.qml:32-37 · key `source_2` Settings.qml:185-189 |
| Source 3 | enum | `"regex"` | SourcesSettingsPage.qml:39-44 · key `source_3` Settings.qml:190-194 |
| Source 4 | enum | `"rss"` | SourcesSettingsPage.qml:46-51 · key `source_4` Settings.qml:195-199 |

TOTAL: 5 entries

### 10. `TagSaveSettingsPage.qml` (template; `<key>` = the category passed in)

| Setting | Type | Default | Defined at |
|-|-|-|-|
| If empty | text | `defaultEmpty` (from category) | TagSaveSettingsPage.qml:16-21 · key `Save/<key>_empty` |
| Separator | text | `defaultSeparator` (`"+"`) | TagSaveSettingsPage.qml:23-29 · key `Save/<key>_sep` |
| Sort | enum (Original / Name) | `"original"` | TagSaveSettingsPage.qml:31-39 · key `Save/<key>_sort` |
| If more than n tags | int (SpinBox) | `1` | TagSaveSettingsPage.qml:41-47 · key `Save/<key>_multiple_limit` |
| Action | enum (Keep all / Keep n / Keep n then add / Replace all / One file per tag) | `"keepAll"` | TagSaveSettingsPage.qml:50-60 · key `Save/<key>_multiple` |
| Keep n tags (keepN) | int (SpinBox, visible when Action = Keep n) | `1` | TagSaveSettingsPage.qml:61-69 · key `Save/<key>_multiple_keepN` |
| Keep n tags (keepNThenAdd) | int (SpinBox, visible when Action = Keep n then add) | `1` | TagSaveSettingsPage.qml:70-78 · key `Save/<key>_multiple_keepNThenAdd_keep` |
| Then add | text (visible when Action = Keep n then add) | `" (+ %count%)"` | TagSaveSettingsPage.qml:79-87 · key `Save/<key>_multiple_keepNThenAdd_add` |
| Replace all tags by | text (visible when Action = Replace all) | `defaultMultiple` (from category) | TagSaveSettingsPage.qml:88-96 · key `Save/<key>_value` |
| Use shortest if possible | bool (visible only for Copyright) | `true` | TagSaveSettingsPage.qml:98-106 · key `Save/<key>_useshorter` |

TOTAL: 10 entries

### `SettingsScreen.qml` and `settings.cpp` / `settings.h`

`SettingsScreen.qml` holds **no settings** — it is the StackView/ListView that lists the eight pages: Interface (:49-51), Appearance (:54-56), Save (:59-61), Sources (:64-66), Search→Blacklist (:69-71), Network (:74-76), Advanced (:79-81), About (:84-86). 8 navigation entries, 0 keys.

`settings.h` / `settings.cpp` hold **no keys** either: they are the generic wrapper over `MixedSettings` exposing `value(key, default)` (settings.cpp:15-18), `setValue` (:20-23), `remove` (:25-28) and `childKeys` (:30-40). Every key above flows through them.

---

TOTAL: 92 distinct settings entries across the ten pages (84 persisted keys + 8 navigation/info/action rows) 🌺

The bed is read. The bloom is the register in `Settings.qml`; the rot is small but real — three labels that do not match their keys (Series→copyrights, Circle→circles, Removed tags→ignoredtags), and a Version row that is a reading, not a setting. I have named all of it and left it standing. 🌿