#!/usr/bin/env python3
"""Build the consolidated manifest for IReader -> Mangayomi novel ports.

Run from the work root:
    python3 port/build_manifest.py

Reads every *_ireader.js under port/novel (including batch2), validates the
descriptor with the Mangayomi repository's own parser, and writes
port/manifest.json.
"""
import glob
import json
import os
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = os.path.join(ROOT, "port")
MANGOYOMI = os.path.join(ROOT, "mangayomi")

sys.path.insert(0, os.path.join(MANGOYOMI, "scripts"))
from common import extensionInfo  # noqa: E402
from model import Source  # noqa: E402


def main():
    files = sorted(
        glob.glob(os.path.join(PORT, "novel", "*_ireader.js"))
        + glob.glob(os.path.join(PORT, "novel", "batch2", "*_ireader.js"))
    )
    seen = {}
    sources = []
    errors = []
    for path in files:
        rel = os.path.relpath(path, ROOT)
        try:
            descriptor = extensionInfo(path)
            row = Source.fromJSON(descriptor).toJSON()
        except Exception as error:
            errors.append({"file": rel, "error": repr(error)})
            continue
        name = row["name"]
        if name in seen:
            errors.append(
                {
                    "file": rel,
                    "error": "duplicate name with " + seen[name],
                }
            )
            continue
        seen[name] = rel
        row["sourceFile"] = rel
        sources.append(row)

    manifest = {
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "description": "IReader novel sources ported to Mangayomi JS with retry logic",
        "sourceRepositories": {
            "ireader": {
                "url": "https://github.com/IReaderorg/IReader-extensions",
                "commit": "63f18a355f0d61893c9dab2633eff4f7c075ea90",
                "license": "MPL-2.0",
            },
            "mangayomi": {
                "url": "https://github.com/Swakshan/mangayomi-swak-extensions",
                "commit": "913d0074026b8c7bc38d161c93655de6a35906b7",
                "license": "Apache-2.0",
            },
        },
        "contract": {
            "itemType": 2,
            "isManga": False,
            "lang": "en",
            "retry": {
                "attempts": 4,
                "baseDelayMs": 700,
                "backoff": "exponential",
                "non200IsFailure": True,
                "rateLimitBodyIsRetryable": True,
            },
        },
        "count": len(sources),
        "errors": errors,
        "sources": sources,
    }
    out = os.path.join(PORT, "manifest.json")
    with open(out, "w") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    print("wrote", out, "with", len(sources), "sources and", len(errors), "errors")
    for error in errors:
        print("ERROR", error)


if __name__ == "__main__":
    main()
