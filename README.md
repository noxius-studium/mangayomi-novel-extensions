# IReader → Mangayomi novel extensions

58 English novel sources from IReader, ported to standalone Mangayomi JavaScript
extensions. Each file carries local retry logic with exponential backoff and
rate-limit detection.

See `manifest.json` for the machine-readable list of every ported source
(name, id, baseUrl, version and source file).

## Layout

- `javascript/novel/src/en/<source>_ireader.js` — one extension per source
- `manifest.json` — generated manifest, 58 entries
- `build_manifest.py` — regenerates the manifest from the JS descriptors using
  the Mangayomi repository's own parser and model
- `PORTS.md` — original batch-1 notes and donor-source mapping

## Contract

- Descriptor is strict JSON inside `const mangayomiSources = [...]`.
- `itemType: 2`, `isManga: false`, `lang: "en"`, `typeSource: "single"`.
- IDs use Mangayomi's `generateHash("en", name)`.
- `class DefaultExtension extends MProvider` implements: `getPopular`,
  `getLatestUpdates`, `search`, `getDetail`, `getHtmlContent`,
  `cleanHtmlContent`, `getFilterList`, `getSourcePreferences`.
- Status codes: `0` ongoing, `1` complete, `5` unknown.
- Chapter links are absolute; `dateUpload` is a milliseconds-since-epoch string.

## Retry behavior

Every file defines local `cfDelay` and `cfRetry` helpers because Mangayomi
loads standalone scripts with no module imports. `requestText` wraps
`Client.get` with four attempts, 700 ms base delay and exponential backoff;
non-200 responses and a `You are being rate limited` body are retried. Where
the donor paginated chapters, a failed page is skipped rather than aborting the
whole list. NovelFull's chapter pages are fetched with concurrency capped at 3.

## Verification

- `node --check` passes for all 58 files.
- Every descriptor parses with `scripts/common.py::extensionInfo` from
  `Swakshan/mangayomi-swak-extensions`.
- 58 unique IDs, 58 unique names, no missing required methods.
- Both source repositories were left unmodified.

Not verified: live HTTP against each site, or execution inside Mangayomi's JS
host. Selectors come from IReader at the pinned commit and may need adjustment
as sites change.

## Provenance

| Repository | Commit | License |
|---|---|---|
| IReaderorg/IReader-extensions | `63f18a355f0d61893c9dab2633eff4f7c075ea90` | MPL 2.0 |
| Swakshan/mangayomi-swak-extensions | `913d0074026b8c7bc38d161c93655de6a35906b7` | Apache 2.0 |

These are behavioral ports with newly written JavaScript, not literal copies of
the Kotlin donors. Keep the provenance note if redistributing.

## Installation

Copy the files from `javascript/novel/src/en/` into a Mangayomi extensions
repository at the same path, then run that repository's
`python3 scripts/generator_source.py`. Do not hand-edit its generated indexes.
