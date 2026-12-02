# IReader → Mangayomi novel extension ports (batch 1)

These are **novel** (`itemType: 2`) Mangayomi JS extensions reconstructed from the
behaviour of IReader's Kotlin novel sources. They are behavioral ports, not literal
translations: selectors, endpoints, pagination and error handling were carried over,
while the JavaScript is newly written.

## Source pins

| Repository | Commit | License |
|---|---|---|
| IReader extensions | `63f18a355f0d61893c9dab2633eff4f7c075ea90` | MPL 2.0 |
| Mangayomi Swak extensions | `913d0074026b8c7bc38d161c93655de6a35906b7` | Apache 2.0 |

Porting from a behaviour map rather than copying Kotlin avoids wholesale MPL text
reuse in an Apache-2.0 repository. If you distribute these publicly, keep the
provenance note and have the licence combination reviewed.

## Ports in this batch

| File | IReader donor | What was carried over |
|---|---|---|
| `novelbuddy_ireader.js` | `sources/en/novelbuddy/.../NovelBuddy.kt` | `.book-item` listings, `bookId` script regex → chapters API, reversed chapter list, content cleanup |
| `novelfire_ireader.js` | `sources/en/novelfire/.../Novelfire.kt` | rank/date explore, `.novel-item`, 100-per-page chapter pagination, `You are being rate limited` detection |
| `lightnovelpub_ireader.js` | `sources/en/lightnovelpub/.../LightNovelPub.kt` | browse selectors, `lnsearchlive` JSON search with HTML fallback, chapter-count pagination |
| `novelfull_ireader.js` | `sources/en/novelfull/.../NovelFull.kt` | archive rows, `data-page` chapter pagination, bounded-concurrency page fetch, `div.txt` paragraphs |
| `webnovel_ireader.js` | `sources/en/webnovel/.../Webnovel.kt` | story/search lists, volume grouping, locked-chapter markers, protocol-relative URLs |

## Retry model

Mangayomi extensions are standalone files with no module imports and no documented
host sleep helper, so each file carries the same local helpers:

- `cfRetry(work, retries = 3, baseDelay = 700)` — retries up to three times with
  exponential backoff (700 ms, 1.4 s, 2.8 s) and rethrows the last error.
- `cfDelay(ms)` — uses `setTimeout` when the JS engine provides it and otherwise
  resolves immediately, so retry still works on a minimal host.
- `requestText()` — wraps `Client.get` in `cfRetry`, treats any non-200 as a
  failure, and explicitly treats a `You are being rate limited` body as retryable.
- NovelFire, LightNovelPub and NovelFull catch per-page failures and continue with
  the remaining chapter pages, so one dead page does not destroy the whole list.
- NovelFull caps chapter-page concurrency at 3 instead of IReader's unbounded fan-out.

Status follows `CONTRIBUTING-JS.md`: `0` ongoing, `1` complete, `5` unknown.
Chapter `dateUpload` is a milliseconds-since-epoch string.

## Installing

1. Copy each `*_ireader.js` file into `javascript/novel/src/en/` in the Mangayomi
   extensions repository.
2. **Do not hand-edit `novel_index.json`** — it is generated. Run:
   ```
   python3 scripts/generator_source.py
   ```
   The generator parses each descriptor, assigns `sourceCodeUrl`, and rewrites
   `novel_index.json` / `index.json` / `anime_index.json`.
3. `novel_index_additions.json` in this folder is a preview of the five rows the
   generator will produce. It is generated with the repository's own `Source`
   model, including its `generateHash("en", name)` IDs.

## Verification performed

- All five files pass `node --check`.
- All five descriptors parse with the repository's own `scripts/common.py`
  `extensionInfo()` parser and produce `itemType: 2`, `isManga: false` rows.
- IDs and index rows were produced by the repository's own `Source.fromJSON().toJSON()`.

**Not verified:** live HTTP against the five sites, and in-app execution inside
Mangayomi's JavaScript host. Selectors were transcribed from IReader at the pinned
commit; sites change, so expect to adjust selectors before relying on them.
Mangayomi has no JS linter or test suite, so syntax and descriptor parsing are the
strongest local checks available.

## Remaining work

IReader has 179 standalone source files, 28 of them novel-specific, plus shared
multisrc families (`madara`, `readnovelfull`, `readwn`, `mtlnovel`, `skynovel`).
Batch 2 should follow the same pattern for the simpler declarative sources first
(`novelbin`, `readnovelfull`, `freewebnovel`, `novelhall`), then the multisrc
families. NovelBuddy and Novel Fire already existed in Mangayomi; these ports are
enhanced replacements with retry logic, so decide which one to keep before copying.
