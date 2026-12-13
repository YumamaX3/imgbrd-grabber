# I18N Study — Upstream language files and a migration plan

Measured from the checkout at `C:\Users\navis\Documents\My Project\Services\Imgbrd Grabber\repo`
(measured on the then-named `feat/docker-native-web-platform` working branch — promoted to `main` and deleted 2026-12-13; upstream pinned `c0414fb5` / `v7.14.0-6`), 2026-12-13.
Every count below was re-derived by parsing the files, not copied from memory.

---

## 1. Inventory of locale files

### 1.1 The main shore: `src/languages/`

20 `.ts` files live here: 19 locale files (including `English.ts`) plus the `YourLanguage.ts` template
(`ls src/languages/*.ts | wc -l` → 20; the directory also holds `CMakeLists.txt` and `format.sh`).

| File | `<TS language>` | Messages | Finished non-plural | of which identical to English | Filled plural msgs | Unfinished |
|-|-|-|-|-|-|-|
| `Arabic.ts` | `ar` | 1157 | 0 | 0 | 0 | 1157 |
| `ChineseSimplified.ts` | `zh-CN` | 1157 | 1005 | 63 | 19 | 133 |
| `ChineseTraditional.ts` | `zh-TW` | 1157 | 1005 | 63 | 19 | 133 |
| `Dutch.ts` | `nl` | 1157 | 0 | 0 | 0 | 1157 |
| `English.ts` | `en` | 1157 | 1138 | 1128 | 19 | 0 |
| `French.ts` | `fr` | 1157 | 1138 | 176 | 19 | 0 |
| `German.ts` | `de` | 1157 | 1127 | 150 | 18 | 12 |
| `Indonesian.ts` | `id` | 1157 | 0 | 0 | 0 | 1157 |
| `Italian.ts` | `it` | 1157 | 0 | 0 | 0 | 1157 |
| `Japanese.ts` | `ja` | 1157 | 1021 | 82 | 1 | 135 |
| `Korean.ts` | `ko` | 1157 | 876 | 51 | 17 | 264 |
| `Polish.ts` | `pl` | 1157 | 1089 | 105 | 17 | 51 |
| `Portuguese.ts` | `pt-PT` | 1157 | 0 | 0 | 0 | 1157 |
| `PortugueseBrazilian.ts` | `pt-BR` | 1157 | 1079 | 115 | 19 | 59 |
| `Russian.ts` | `ru` | 1157 | 1138 | 49 | 19 | 0 |
| `Spanish.ts` | `es-ES` | 1157 | 806 | 60 | 16 | 335 |
| `Turkish.ts` | `tr` | 1157 | 1134 | 65 | 0 | 23 |
| `Ukrainian.ts` | `uk` | 1157 | 1134 | 58 | 19 | 4 |
| `Vietnamese.ts` | `vi` | 1157 | 0 | 0 | 0 | 1157 |
| `YourLanguage.ts` | *(absent)* | 1157 | 0 | 0 | 19 (all empty `<numerusform/>`) | 1157 |

Facts that hold for **every** file:

- **1157 messages** = 1138 ordinary messages + **19 `numerus="yes"`** plural messages
  (each file carries exactly 19 `numerus` messages; `YourLanguage.ts` has 19 empty `<numerusform/>`).
- **63 `<context>`** elements, one per C++ class (context names are class names: `OptionsWindow` 362
  messages, `SourcesSettingsWindow` 77, `QObject` 72, `DownloadsTab` 45, `MainWindow` 45, … down to
  `LanguageLoader`, `TagsDock`, `ToggleColumnsTableView`, `WikiDock` with 1 each).
- **876 distinct `<source>` strings**; 122 source strings appear in more than one message
  (all of them across different contexts, e.g. `Tags` in 9 contexts).
- **70 messages** originate from `src/lib/src` locations, **1087** from `src/gui/src`
  (classified by the `<location filename>` attribute).
- Encoding: UTF-8 **without BOM**, **LF** line endings, no CRLF in any file (checked byte-wise).
- Zero `type="vanished"` or `type="obsolete"` messages in any file.
- `English.ts` is itself a translation file: 10 non-plural messages differ from their `<source>`
  (e.g. `<source>Filesize</source>` → `<translation>File size</translation>`, and
  `An error occured …` → `An error occurred …` at `English.ts:799-804`).

Every column of the table is re-derivable with this command, run from `src/languages/` (Python 3,
standard library only):

```bash
python -c "
import xml.etree.ElementTree as ET, glob
for f in sorted(glob.glob('*.ts')):
    r=ET.parse(f).getroot(); msgs=unf=done=same=pf=0
    for c in r.findall('context'):
        for m in c.findall('message'):
            msgs+=1; tr=m.find('translation')
            if tr is None: continue
            forms=tr.findall('numerusform')
            if forms:
                if any((x.text or '').strip() for x in forms): pf+=1
            elif tr.get('type')=='unfinished': unf+=1
            else:
                t=''.join(tr.itertext())
                if t.strip(): done+=1
                if t==m.findtext('source'): same+=1
    print(f'{f:26} msgs={msgs} unfinished={unf} finished={done} identical={same} plural_filled={pf}')
"
```

`finished` counts completed non-plural messages, `identical` those whose text equals the English
source, `plural_filled` the plural messages with at least one non-empty form.

### 1.2 The other two translation shores

`crowdin.yml:1-7` maps the same template to three trees:

| Tree | Template | Locale files | Messages per file |
|-|-|-|-|
| `src/languages/` | `YourLanguage.ts` | 19 locales | 1157 |
| `src/gui-qml/languages/` | `YourLanguage.ts` | 19 locales | 213 (`qsTr` strings, 224 `qsTr` calls in the QML sources) |
| `src/crash-reporter/languages/` | `YourLanguage.ts` | 19 locales | 10 |

The QML shore is likewise half-translated: `Spanish.ts` has 113 unfinished of 213, `Russian.ts` 0,
`Arabic/Dutch/Indonesian/Italian/Portuguese/Vietnamese` 213 (full stubs).

### 1.3 The locale roster and display names

`src/dist/common/languages/languages.ini:1-20` names 19 locales for the picker, e.g.
`French=French - Français`, `ChineseSimplified=Chinese (Simplified) - 中文（简体）`,
`PortugueseBrazilian="Portuguese, Brazilian - Português, Brasil"`. The `[innosetup]` group
(`languages.ini:22-28`) maps installer codes (`en`, `fr`, `ru`, `es`, `de`, `vi`) back to Grabber names,
consumed at `src/gui/src/main-window.cpp:108-115`.

Only the locales with a built `.qm` can be selected at runtime (§3.1). The Windows installer ships
twelve of them plus the ini (`scripts/windows-setup/setup.iss:161-173`: zh-CN, en, fr, de, ja, ko, pl,
pt-BR, ru, es, tr, uk), and Qt's own dialogs only for en/fr/ru (`setup.iss:174-176`). Seven locales are
present as `.ts` but never shipped: Arabic, ChineseTraditional, Dutch, Indonesian, Italian, Portuguese,
Vietnamese.

---

## 2. The key and format scheme

The format is **Qt Linguist TS** (XML, `<TS version="2.1">`), compiled to binary `.qm` by
`lrelease` (`src/languages/CMakeLists.txt:3,21-22`).

Shape, quoted from `src/languages/English.ts:1-36`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE TS>
<TS version="2.1" language="en" sourcelanguage="en">
  <context>
    <name>AboutWindow</name>
    <message>
      <location filename="../gui/src/about-window.ui" line="20"/>
      <source>About Grabber</source>
      <translation>About Grabber</translation>
    </message>
    <message>
      <location filename="../gui/src/about-window.cpp" line="43"/>
      <source>A new version is available: %1</source>
      <translation>A new version is available: %1</translation>
    </message>
```

**The key is `(context, source)` — the English source text itself.** There is no stable message id.
Consequences that shape the migration:

- Editing an English string orphans its translations (the entry becomes `vanished` on the next
  `lupdate`; none are present today because the tree was regenerated).
- The same source string repeated in several contexts is translated independently (122 such strings),
  and translators can (and did) translate them differently (§5.3).

Plural messages carry the Qt `numerus` attribute and a list of forms, quoted from
`src/languages/Russian.ts:739-748`:

```xml
    <message numerus="yes">
      <location filename="../gui/src/tabs/downloads-tab.cpp" line="421"/>
      <source>Loading %n download(s)</source>
      <translation>
        <numerusform>Загружается %n загрузка</numerusform>
        <numerusform>Загружаются %n загрузки</numerusform>
        <numerusform>Загружаются %n загрузок</numerusform>
        <numerusform>Загружаются %n загрузок</numerusform>
      </translation>
    </message>
```

Untranslated entries are `<translation type="unfinished"/>` (`English.ts` has none; `YourLanguage.ts`
has 1157). `format.sh` normalizes the XML and, for every file except `YourLanguage`, strips empty
`<numerusform/>` and collapses empty unfinished translations
(`src/languages/format.sh:5-13`).

`YourLanguage.ts` is the template handed to new translators: its root has no `language` attribute
(`YourLanguage.ts:3`) and every message is unfinished. It is deliberately excluded from `.qm`
generation (`CMakeLists.txt:9`) so it never appears in the picker.

---

## 3. Runtime selection and fallback (C++)

### 3.1 Listing available languages

`src/lib/src/language-loader.cpp:15-32`:

```cpp
QSettings fullLanguages(m_path + "languages.ini", QSettings::IniFormat);
QStringList languageFiles = QDir(m_path).entryList({ QStringLiteral("*.qm") }, QDir::Files);
...
if (!languages.contains("English")) {
    languages[""] = "English";
}
```

- A locale is offered **only if its `.qm` exists** in the languages directory.
- The display name comes from `languages.ini`; missing entries fall back to the raw file name
  (`fullLanguages.value(lang, lang)`, line 23).
- If `English.qm` is absent, the empty key `""` is offered as "English" (line 27-29) — the empty
  language means *no translator installed*, i.e. the source strings.

### 3.2 Installing a language

`src/lib/src/language-loader.cpp:34-60`:

```cpp
const bool general = m_translator.load(m_path + lang + ".qm");
const bool qt = m_qtTranslator.load(m_path + "qt/" + lang + ".qm");
QLocale::setDefault(useSystemLocale ? QLocale::system() : localeFromString(lang));
emit languageChanged();
return general && qt;
```

Two translators are installed (`install()`, lines 34-39): Grabber's own and Qt's base translations
(`languages/qt/<lang>.qm`). `useSystemLocale` decides whether **dates and numbers** follow the system
locale or the chosen language (`QLocale::setDefault`, line 55; the checkbox is
`src/gui/src/settings/options-window.ui:399-405`, “Use system locale for dates and numbers”).

### 3.3 Fallback behaviour

- **Missing `.qm`** → `QTranslator::load` returns false, nothing is installed, every `tr()` returns its
  English source argument. This is Qt's built-in fallback: there is no per-key fallback chain and no
  separate "fallback locale" concept.
- **Missing key inside an installed `.qm`** → Qt returns the `<source>` text for that message.
- `localeFromString()` (`language-loader.cpp:62-106`) only resolves the *locale object* (for dates,
  numbers, calendar): special cases for Chinese script (64-70) and `pt-BR` (73-75), a name→`QLocale::Language`
  map (77-95), system-locale reuse when the language matches (97-100), and a final fallback
  `return QLocale(tr("en_US")); // TODO` (line 105) — note that even this fallback string is itself a
  translatable message (context `LanguageLoader`, `English.ts:1545-1550`).

### 3.4 Where selection is wired

| Site | Citation |
|-|-|
| Main window loads translations at startup from `settings.ini` (`language`, default `English`; `useSystemLocale`, default `true`) | `src/gui/src/main-window.cpp:121-123` |
| First-launch language inherited from the Inno Setup installer | `src/gui/src/main-window.cpp:102-119` |
| Start window combo, default “English” | `src/gui/src/settings/start-window.cpp:26-31` |
| Start window saves and emits `languageChanged` | `src/gui/src/settings/start-window.cpp:102-105` |
| Options window combo populated from `getAllLanguages()` | `src/gui/src/settings/options-window.cpp:76-85` |
| Options window saves and emits `languageChanged(lang, useSystemLocale)` | `src/gui/src/settings/options-window.cpp:1720-1725` |
| Both windows connected to `LanguageLoader::setLanguage` | `src/gui/src/main-window.cpp:482,835` |
| Live retranslation of widgets on `QEvent::LanguageChange` | `src/gui/src/main-window.cpp:749-751`, `src/gui/src/tabs/downloads-tab.cpp:89-90`, docks (`favorites-dock.cpp:64-65`, `settings-dock.cpp:37-38`, …) |
| QML front-end: install + `QQmlEngine::retranslate` | `src/gui-qml/src/main.cpp:123-128` |
| Crash reporter: own translator loaded from `crashreporter/<lang>` | `src/crash-reporter/src/crash-reporter-window.cpp:45-50` |

The CLI (`src/cli`) installs no translator — it is untranslated.

Date/number formatting follows the selected `QLocale` elsewhere, e.g. the calendar in
`src/gui/src/search-window.cpp:23` (`QLocale(language.toLower().left(2))`) and the batch speed/size
labels in `src/gui/src/batch/batch-window.cpp:206,306,317,398-399`.

---

## 4. Placeholders and interpolation

Census over `English.ts` (parsed):

| Pattern | Occurrences | Example (file:line) |
|-|-|-|
| `%1` | 53 | `A new version is available: %1` (`English.ts:28`) |
| `%2` / `%3` / `%4` | 16 / 5 / 2 | `<b>Average speed:</b> %1 %2<br/><br/><b>Elapsed time:</b> %3<br/><b>Remaining time:</b> %4` (`src/gui/src/batch/batch-window.cpp:399`) |
| `%n` (plural count, only inside `numerus` messages) | 19 messages | `Loading %n download(s)` (`English.ts:739`) |
| `%%` (literal percent, Qt escape) | 2 messages | `… <b>Note:</b> %2 %%<br/> …` (`English.ts:1113`), `The %%1% token does not exist …` (`English.ts:4352`) |
| `{website}`, `{contributors}` (named tokens) | 3 messages | `<u>Contributors:</u> {contributors}` (`English.ts:24`) |

Named tokens are **not** interpolated by Qt: they are plain text replaced afterwards with
`QString::replace`, e.g. `ui->labelCreator->text().replace("{website}", PROJECT_WEBSITE_URL)` and
`… .replace("{contributors}", contributors)` (`src/gui/src/about-window.cpp:24,28`), and
`{website}`/`{github}` in `src/gui/src/settings/start-window.cpp:22-23`.

Also present in source strings and easy to mistake for placeholders: filename-template tokens such as
`%tag%`, `%type%`, `%number%` (`OptionsWindow` help text) and `%num%` (`QObject` warning) — these are
*user* tokens documented to the user, not translation slots.

Markup is embedded in the strings themselves: 19 messages contain literal HTML tags after XML
unescaping (`<b>`, `<br/>`, `<i>`, `<u>`, `<a href>`, up to a full
`<html><head/><body>…</body></html>` document, `English.ts:13`). Four messages contain real embedded
newlines, e.g. `English.ts:799-801`:

```xml
      <source>An error occured saving the image.
%1
Please solve the issue before resuming the download.</source>
```

Ampersands are Qt keyboard mnemonics and are escaped as `&amp;` (54 occurrences in `English.ts`), e.g.
`O&amp;k` (`English.ts:1158`), `Mark as &amp;viewed` (`English.ts:1183`), `Get &amp;selected`
(`English.ts:1188`).

---

## 5. Translation quality signals

All checks below were run mechanically against the parsed files.

### 5.1 Stub locales (six files are placeholders)

`Arabic.ts`, `Dutch.ts`, `Indonesian.ts`, `Italian.ts`, `Portuguese.ts`, `Vietnamese.ts` are
**byte-identical to each other except line 3** (the `<TS language>` attribute; verified by diff), each
243 843 bytes, all 1157 messages `unfinished`. They are generated by `lupdate`, not translated.

### 5.2 Finished entries that are still English

Among finished, non-plural entries longer than 3 characters:
French 133/1077 (12 %), German 113/1066 (11 %), pt-BR 73/1019 (7 %), Polish 59/1029 (6 %),
Spanish 35/760 (5 %), Japanese 38/962 (4 %), Korean 27/823 (3 %), and 63 identical entries in each
Chinese file. Some are legitimately identical (`Id`, `Md5`, `Url`, `+`), many are untranslated leftovers
(`AddGroupWindow`/`Tags`, `BatchWindow`/`Details` in German).

### 5.3 Inconsistent translations of one source

Within a single locale the same English source is translated differently in different contexts.
French has 11 such sources, e.g. `Images per page` → both `Limite d'images` and `Images par page`,
`Remove` → both `Retirer` and `Supprimer`, `Download` → both `Téléchargement` and `Télécharger`.

### 5.4 Plural coverage

`numerusform` counts per file (all 19 plural messages; "filled" = at least one non-empty form):

| Locale | Filled plural msgs | Forms per filled message | Note |
|-|-|-|-|
| en, fr, pt-BR, zh-CN, zh-TW | 19 | en/fr/pt-BR 2; zh 1 | |
| ru, uk | 19 | 4 | cover the Slavic CLDR categories |
| pl | 17 | 4 | |
| de | 18 | 2 (one message has 0) | |
| es | 16 | 2 | |
| ko | 17 | 1 | Korean has a single CLDR category |
| ja | 1 | 1 | 18 of 19 plural messages left empty |
| tr | 0 | — | all 19 plural messages unfinished despite 1134 finished ordinary ones |
| ar | 0 | — | Arabic needs six CLDR forms; none exist |

Empty plural translations fall back to the English singular/plural text.

### 5.5 Formatting hazards found

| Locale | Hazard | Citation |
|-|-|-|
| Russian | About dialog closes `</htm>` instead of `</html>` | `Russian.ts:14` |
| Turkish | `Score` translation drops the `<br/>` line break | `Turkish.ts:1318-1319` |
| Turkish | lone `%` in the source (meant as `%%`) translated to `%%` | source `English.ts:1223`; flagged in `Turkish.ts` (`FavoritesTab`) |
| Chinese | `en_US` fallback locale string translated to `zh_CN` | `ChineseSimplified.ts:1537-1538` |

No placeholder (`%1`…`%4`, `%n`, `{}` tokens) was dropped or renumbered anywhere else; all other files
passed the placeholder and HTML-tag balance checks.

---

## 6. Recommended i18n approach for the new platform

The platform is React 19 + Vite on the web and a TS API on Node 22
(`docs/ARCHITECTURE-DECISIONS.md:47-58,130-137`). What upstream needs, measured above:

1. **CLDR plurals** for a dozen locales, including 4-form Slavic and 6-form Arabic (19 plural messages,
   §5.4) — so a library that delegates to `Intl.PluralRules` is required.
2. **Runtime language switching** without reload (Qt retranslates live, §3.4).
3. **Rich strings** — markup inside messages (§4) needs a component-based renderer, not raw HTML injection.
4. **Context grouping** (63 contexts) to keep the 876 sources organised and to allow per-context keying.
5. **Reuse of existing translations** where they exist (13 locales have substantive content: en, fr, de, ja, ko, pl, pt-BR, ru, es, tr, uk, zh-CN, zh-TW, §1.1).
6. Backend messages too (the Qt engine itself owns 70 messages; the API will own its own).

**Recommendation: i18next + react-i18next.**

| Option | Assessment |
|-|-|
| **i18next / react-i18next** | JSON resources; `_one/_few/_many/_other` suffix keys generated from `Intl.PluralRules` and matched exactly to CLDR categories; `{{count}}` replaces `%n`; `{{name}}` interpolation replaces `%1` and `{website}`; the `<Trans>` component renders embedded markup safely (React elements instead of `dangerouslySetInnerHTML`); namespaces map 1:1 onto Qt contexts; `changeLanguage()` gives the live switch; the same package runs in the API for server-side messages. |
| react-intl (FormatJS) | Also strong (ICU MessageFormat has native plural/select), but the migration must convert Qt messages into ICU syntax and the tooling is heavier; the runtime switch and the namespace-per-context mapping are less direct. |
| Custom | Re-implements plural rules, interpolation and markup handling for 19 locales — exactly the work these libraries already do correctly. |

Rationale grounded in upstream: i18next's plural suffix keys are a direct target for Qt's ordered
`numerusform` list, its interpolation syntax is a direct target for Qt's `%1` placeholders, and its
namespace concept preserves the context structure that Qt translators relied on.

---

## 7. Migration mapping

### 7.1 Key mapping

Upstream key = `(context, source)`. Recommended target key:

```
<namespace>.<stableId>          e.g.  optionsWindow.language.title
```

- **namespace** ← the Qt `<context>` name, camel-cased (`OptionsWindow` → `optionsWindow`).
- **stableId** ← a slug of the English source, generated once and stored in a mapping file
  (`i18n/keymap.json`) together with the original context and source text.
- Reason: source text as key is fragile (the English file itself already corrected `occured` →
  `occurred`, `Filesize` → `File size`, §1.1), and duplicate sources in different contexts must stay
  independent (122 cases, §2).
- Duplicate sources inside one context do not exist (checked), so `(context, source)` → id is unique.

### 7.2 What to keep verbatim

- Every translated string's **text**, including markup and the CLDR form order.
- The `languages.ini` display names (`languages.ini:1-20`) as the locale manifest labels.
- The locale tags already used: `ar, zh-CN, zh-TW, nl, en, fr, de, id, it, ja, ko, pl, pt-PT, pt-BR,
  ru, es-ES, tr, uk, vi` (root `<TS language>` attributes).

### 7.3 What to convert

| Qt | Target |
|-|-|
| `%1`, `%2`, … | named interpolation `{{value1}}`, `{{value2}}`, … (or semantic names per message) |
| `%n` + `numerusform` list | `{{count}}` + `_one/_few/_many/_other` keys, forms assigned to CLDR categories by the locale's plural rule (Qt stores forms in CLDR order) |
| `%%` | literal `%` (no escape needed in JSON) |
| `{website}`, `{contributors}` | `{{website}}`, `{{contributors}}` (now real interpolation) |
| `&amp;` mnemonic | keep the letter, drop the `&` (web accelerators are browser-managed); record the original in the mapping |
| embedded `<b>`, `<br/>`, `<a>` | keep as-is, render via `<Trans>` |
| `\n` inside strings | keep as `\n` in JSON |

### 7.4 What to drop

- `<location filename line>` elements (build metadata for Qt Linguist).
- `<translation type="unfinished"/>` entries, and empty `<numerusform/>` values
  (`format.sh:9` already deletes the latter).
- The six stub locales (§5.1) until someone actually translates them; keeping them would offer empty
  languages in the picker.
- The `<html><head/><body>` wrapper of the About message (keep the inner `<p>`/`<a>` markup).
- The `LanguageLoader` / `en_US` message (`English.ts:1545-1550`): it exists only because a fallback
  locale string was marked translatable.
- The `languages/qt/*.qm` concept (Qt's own dialog translations) — irrelevant to a web UI.

### 7.5 What must be re-implemented, not ported

- `useSystemLocale` semantics (`language-loader.cpp:55`, `options-window.ui:399-405`): in the web app,
  dates and numbers should follow `Intl` with an explicit "follow browser/use selected language"
  setting.
- The `QLocale`-based formatting spread through the GUI (`search-window.cpp:23`,
  `batch-window.cpp:398-399`, `favorites-tab.cpp:149`) → replace with `Intl.DateTimeFormat` /
  `Intl.NumberFormat` bound to the active locale.

### 7.6 Worked examples (extracted → target)

Three real messages, converted end-to-end so an engineer can see the whole transform. The keymap
entry for each is `{ namespace, id, context, source, placeholders }`.

**A. Simple placeholder** — `English.ts:26-30`:

```xml
    <message>
      <location filename="../gui/src/about-window.cpp" line="43"/>
      <source>A new version is available: %1</source>
      <translation>A new version is available: %1</translation>
    </message>
```

→ keymap `{ "namespace": "aboutWindow", "id": "newVersionAvailable", "context": "AboutWindow",
"source": "A new version is available: %1", "placeholders": ["%1 → version"] }`

`en/aboutWindow.json`:

```json
{ "newVersionAvailable": "A new version is available: {{version}}" }
```

`fr/aboutWindow.json` (from `French.ts:29`, same context):

```json
{ "newVersionAvailable": "Une nouvelle version est disponible : {{version}}" }
```

**B. Plural** — `English.ts:737-744`:

```xml
    <message numerus="yes">
      <location filename="../gui/src/tabs/downloads-tab.cpp" line="421"/>
      <source>Loading %n download(s)</source>
      <translation>
        <numerusform>Loading %n download</numerusform>
        <numerusform>Loading %n downloads</numerusform>
      </translation>
    </message>
```

→ keymap `{ "namespace": "downloadsTab", "id": "loadingDownloads", "context": "DownloadsTab",
"source": "Loading %n download(s)", "placeholders": ["%n → count"] }`

`en/downloadsTab.json`:

```json
{ "loadingDownloads_one": "Loading {{count}} download",
  "loadingDownloads_other": "Loading {{count}} downloads" }
```

`ru/downloadsTab.json` (forms from `Russian.ts:743-746`, assigned by Russian's CLDR rule
one/few/many/other):

```json
{ "loadingDownloads_one": "Загружается {{count}} загрузка",
  "loadingDownloads_few": "Загружаются {{count}} загрузки",
  "loadingDownloads_many": "Загружаются {{count}} загрузок",
  "loadingDownloads_other": "Загружаются {{count}} загрузок" }
```

**C. Named token + markup** — `English.ts:21-25`:

```xml
    <message>
      <location filename="../gui/src/about-window.ui" line="89"/>
      <source>&lt;u&gt;Contributors:&lt;/u&gt; {contributors}</source>
      <translation>&lt;u&gt;Contributors:&lt;/u&gt; {contributors}</translation>
    </message>
```

→ keymap `{ "namespace": "aboutWindow", "id": "contributors", "context": "AboutWindow",
"source": "<u>Contributors:</u> {contributors}", "placeholders": ["{contributors}"] }`

`en/aboutWindow.json`:

```json
{ "contributors": "<u>Contributors:</u> {{contributors}}" }
```

Rendered with `<Trans t={t} i18nKey="aboutWindow.contributors"
values={{ contributors }} components={{ u: <u /> }} />`; the `{website}` links in the About text
(`about-window.cpp:24`) use the same pattern with `components={{ a: <a href={PROJECT_WEBSITE_URL} /> }}`.

---

## 8. Pitfalls for translators

1. **Plurals.** Keep every `numerusform` the locale's rule needs: ru/uk/pl four, ar six, cs/sk-style
   locales four, ja/ko/zh/tr one. Qt silently falls back to English when forms are missing
   (18 empty Japanese forms, 0 Turkish forms, §5.4). In i18next the equivalent failure is writing only
   `_other`.
2. **Placeholders.** Keep all `%N`/`{{…}}` tokens, never renumber, never drop one. A literal percent
   must be written as `%%` in Qt (`English.ts:1113`) but as plain `%` in JSON.
3. **HTML in strings.** Tags must balance and must not be dropped (`Russian.ts:14`, `Turkish.ts:1319`).
   In React, keep them as real elements via `<Trans>`, never `dangerouslySetInnerHTML`.
4. **Ampersand mnemonics.** `&` marks the keyboard accelerator in Qt (`O&amp;k`); in a browser it is a
   literal character. Don't blindly copy `&`.
5. **Right-to-left.** Arabic is one of the 19 locales (stub today). Upstream does almost nothing for
   RTL: the only layout-direction read in the whole tree is
   `QApplication::layoutDirection()` for the progress bar (`src/gui/src/progress-bar-delegate.cpp:26`).
   A web front-end must add `dir="rtl"` and CSS logical properties from the start.
6. **Embedded newlines.** Four messages contain real `\n` (`English.ts:799-801`); keep them.
7. **Numbers and dates.** They are formatted by `QLocale`, separately from the translation
   (`language-loader.cpp:55`) — translating text does not change number formats, and vice versa.
8. **Identical English.** A finished entry equal to English may be legitimate (`Id`, `Url`, `+`) or a
   missed translation (§5.2) — check before "fixing".
9. **Context matters.** The same word in different contexts may need different translations
   (`Images per page` → *limite* vs *par page*, §5.3); the namespace mapping preserves that freedom.
10. **Stale template.** `YourLanguage.ts` is regenerated by `lupdate` (`CMakeLists.txt:21`); always
    start from the current template, never from an old translation file.
