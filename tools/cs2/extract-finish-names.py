"""Extract real CS2 finish names and descriptions from the game's own texts.

Every paint kit in `scripts/items/items_game.txt` declares two localization
tokens:

  * `description_tag`     -> `#PaintKit_<kit>_Tag`  (short finish name)
  * `description_string`  -> `#PaintKit_<kit>`      (flavor description)

The strings live in `resource/csgo_english.txt` of the installed game.
This tool joins the three sources and writes one JSON map keyed by kitId:

  build/finish-name-map.json

Each entry carries the kit token (items_game `name`), the decoded human-readable
`name` and `description`, the tokens actually looked up, and whether the lookup
was exact or case-insensitive.  Nothing is guessed: missing tokens or empty
localization values stay empty/null and are counted as unresolved.  All kits in
`items_game.txt` are emitted (flagged `mapped` / `extracted`) so the file is a
complete join, not only the currently mapped subset.

`mapped` means the kitId is a key of `build/finishes/kits.json`.
`extracted` means `assets/finishes/<kitId>/swatch.png` exists (the swatch
library produced by tools/cs2/make-finish-swatches.py).

Inputs are read-only.  Output defaults to `build/finish-name-map.json`.

usage:
  python tools/cs2/extract-finish-names.py
  python tools/cs2/extract-finish-names.py --out build/finish-name-map.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]

DEFAULT_ITEMS = ROOT / "build/finish-schema-evidence/items_game.txt"
DEFAULT_LOCALIZATION = (
    ROOT / "build/counter-strike-export/glove-lang/resource/csgo_english.txt"
)
DEFAULT_KITS = ROOT / "build/finishes/kits.json"
DEFAULT_EXTRACTED = game_files("assets/finishes")
DEFAULT_OUT = ROOT / "build/finish-name-map.json"

_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", '"': '"', "\\": "\\"}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tokenize_kv(text: str):
    """Yield (token, was_quoted) for Valve KeyValues text.

    Handles `//` line comments outside strings, escaped quotes/backslashes
    inside quoted strings, braces, and bare tokens.  Escapes are kept raw in
    the token so the caller can decode localization values explicitly.
    """
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and i + 1 < n and text[i + 1] == "/":
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == '"':
            i += 1
            parts: list[str] = []
            while i < n:
                ch = text[i]
                if ch == "\\" and i + 1 < n:
                    parts.append(text[i : i + 2])
                    i += 2
                    continue
                if ch == '"':
                    i += 1
                    break
                parts.append(ch)
                i += 1
            yield "".join(parts), True
            continue
        if c in "{}":
            yield c, False
            i += 1
            continue
        if c in " \t\r\n\ufeff":
            i += 1
            continue
        j = i
        while j < n and text[j] not in ' \t\r\n{}"':
            j += 1
        yield text[i:j], False
        i = j


def parse_kv(text: str) -> dict:
    """Parse KeyValues into nested dicts, merging duplicate blocks.

    Duplicate blocks (items_game.txt has several `paint_kits` blocks) are merged
    the way Valve's loader does, with later keys overriding earlier ones.
    Anonymous brace blocks are merged into their parent.
    """
    root: dict = {}
    stack = [root]
    opened: list[str | None] = []
    key: str | None = None
    for token, quoted in tokenize_kv(text):
        if not quoted and token == "{":
            stack.append({})
            opened.append(key)
            key = None
        elif not quoted and token == "}":
            if len(stack) == 1:
                key = None
                continue
            child = stack.pop()
            name = opened.pop()
            parent = stack[-1]
            if name is None:
                parent.update(child)
            else:
                existing = parent.get(name)
                if isinstance(existing, dict):
                    existing.update(child)
                else:
                    parent[name] = child
            key = None
        elif key is None:
            key = token
        else:
            stack[-1][key] = token
            key = None
    return root


def decode_loc_value(value: str) -> str:
    """Decode Valve localization escapes (\\n, \\", \\\\, ...)."""
    if "\\" not in value:
        return value
    out: list[str] = []
    i = 0
    n = len(value)
    while i < n:
        ch = value[i]
        if ch == "\\" and i + 1 < n:
            nxt = value[i + 1]
            if nxt in _ESCAPES:
                out.append(_ESCAPES[nxt])
            else:
                # Unknown escape: keep both characters so nothing is invented.
                out.append(ch)
                out.append(nxt)
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def build_ci_index(tokens: dict[str, str]) -> tuple[dict[str, str], set[str]]:
    """Case-insensitive key index plus keys whose lowercase form collides."""
    index: dict[str, str] = {}
    collisions: set[str] = set()
    for key in tokens:
        lower = key.lower()
        if lower in index and index[lower] != key:
            collisions.add(lower)
        else:
            index[lower] = key
    return index, collisions


def resolve_token(
    raw_token: str | None,
    tokens: dict[str, str],
    ci_index: dict[str, str],
    ci_collisions: set[str],
) -> dict | None:
    """Look up an items_game token (with or without leading #) in Tokens."""
    if not raw_token:
        return None
    token = raw_token.strip()
    if token.startswith("#"):
        token = token[1:]
    if not token:
        return None
    if token in tokens:
        return {"key": token, "raw": tokens[token], "match": "exact"}
    lower = token.lower()
    if lower in ci_index and lower not in ci_collisions:
        key = ci_index[lower]
        return {"key": key, "raw": tokens[key], "match": "case-insensitive"}
    return None


def rel_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def kit_sort_key(kit_id: str):
    return (0, int(kit_id)) if kit_id.isdigit() else (1, kit_id)


def read_extracted_kits(
    extracted_dir: Path,
) -> tuple[dict[str, dict[str, str]], list[dict]]:
    """Return kitId -> {folder, swatch} for swatch-extracted finish kits.

    A kit counts as extracted when `assets/finishes/<kitId>/swatch.png` exists.
    Hidden entries (e.g. `.work`) and folders without a swatch are ignored and
    listed in the consistency report rather than counted.
    """
    folders: dict[str, dict[str, str]] = {}
    ignored: list[dict] = []
    if not extracted_dir.is_dir():
        return folders, [
            {"path": str(extracted_dir), "reason": "extracted directory missing"}
        ]
    for entry in sorted(extracted_dir.iterdir(), key=lambda p: p.name):
        if entry.name.startswith("."):
            continue
        if not entry.is_dir():
            ignored.append({"entry": entry.name, "reason": "not a directory"})
            continue
        if not entry.name.isdigit():
            ignored.append({"entry": entry.name, "reason": "not a numeric kitId folder"})
            continue
        swatch = entry / "swatch.png"
        if not swatch.is_file():
            ignored.append({"entry": entry.name, "reason": "missing swatch.png"})
            continue
        kit_id = entry.name
        if kit_id in folders:
            ignored.append({"entry": entry.name, "reason": "duplicate kitId folder"})
            continue
        folders[kit_id] = {"folder": entry.name, "swatch": rel_path(swatch)}
    return folders, ignored


def build_counts(records: dict[str, dict], ids: list[str] | set[str]) -> dict:
    rows = [records[kid] for kid in sorted(ids, key=kit_sort_key)]
    total = len(rows)
    name_resolved = [r for r in rows if r["name"] is not None]
    desc_resolved = [r for r in rows if r["description"] is not None]
    non_empty_name = [r for r in rows if r["name"]]
    non_empty_desc = [r for r in rows if r["description"]]
    both = [r for r in rows if r["name"] and r["description"]]
    missing_name = [
        {"kitId": r["kitId"], "token": r["token"], "reason": r.get("unresolvedReason")}
        for r in rows
        if r["name"] is None
    ]
    missing_desc = [
        {"kitId": r["kitId"], "token": r["token"], "reason": r.get("unresolvedReason")}
        for r in rows
        if r["description"] is None
    ]
    empty_desc = [
        {"kitId": r["kitId"], "token": r["token"]} for r in rows if r["description"] == ""
    ]
    return {
        "total": total,
        "nameResolved": len(name_resolved),
        "nameNonEmpty": len(non_empty_name),
        "descriptionResolved": len(desc_resolved),
        "descriptionNonEmpty": len(non_empty_desc),
        "nameAndDescriptionResolved": len(
            [r for r in rows if r["name"] is not None and r["description"] is not None]
        ),
        "nameAndNonEmptyDescription": len(both),
        "caseInsensitiveNames": [
            {
                "kitId": r["kitId"],
                "token": r["token"],
                "declared": r["nameToken"],
                "matchedKey": r["nameLocKey"],
                "name": r["name"],
            }
            for r in name_resolved
            if r["nameMatch"] == "case-insensitive"
        ],
        "caseInsensitiveDescriptions": [
            {
                "kitId": r["kitId"],
                "token": r["token"],
                "declared": r["descriptionToken"],
                "matchedKey": r["descriptionLocKey"],
            }
            for r in desc_resolved
            if r["descriptionMatch"] == "case-insensitive"
        ],
        "unresolvedNames": missing_name,
        "unresolvedDescriptions": missing_desc,
        "emptyDescriptions": empty_desc,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Join items_game.txt paint kits with csgo_english.txt names/descriptions."
    )
    parser.add_argument("--items", type=Path, default=DEFAULT_ITEMS)
    parser.add_argument("--localization", type=Path, default=DEFAULT_LOCALIZATION)
    parser.add_argument("--kits", type=Path, default=DEFAULT_KITS)
    parser.add_argument("--extracted-dir", type=Path, default=DEFAULT_EXTRACTED)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()

    for label, path in (
        ("items_game", args.items),
        ("localization", args.localization),
        ("kits.json", args.kits),
    ):
        if not path.is_file():
            print(f"error: {label} file not found: {path}", file=sys.stderr)
            return 2

    items_text = args.items.read_text(encoding="utf-8", errors="replace")
    loc_text = args.localization.read_text(encoding="utf-8-sig", errors="replace")

    game = parse_kv(items_text).get("items_game") or {}
    paint_kits = game.get("paint_kits") or {}
    lang = parse_kv(loc_text).get("lang") or {}
    tokens = lang.get("Tokens") or {}
    if not isinstance(tokens, dict):
        print("error: localization file has no lang/Tokens block", file=sys.stderr)
        return 2

    ci_index, ci_collisions = build_ci_index(tokens)

    kits_json = json.loads(args.kits.read_text(encoding="utf-8"))
    mapped_ids = {str(key) for key in kits_json.keys()}
    extracted_folders, ignored_extracted = read_extracted_kits(args.extracted_dir)
    extracted_ids = set(extracted_folders)

    paint_kit_ids = [str(k) for k in paint_kits.keys()]
    numeric_sorted = sorted(paint_kit_ids, key=kit_sort_key)

    records: dict[str, dict] = {}
    consistency: dict[str, list] = {
        "mappedNameMismatches": [],
        "extractedNotInMapped": [],
        "extractedNotInPaintKits": [],
        "mappedNotInPaintKits": [],
        "ignoredExtractedEntries": ignored_extracted,
    }

    for kit_id in numeric_sorted:
        entry = paint_kits.get(kit_id)
        if not isinstance(entry, dict):
            continue
        token = entry.get("name")
        raw_desc_token = entry.get("description_string")
        raw_name_token = entry.get("description_tag")
        name_hit = resolve_token(raw_name_token, tokens, ci_index, ci_collisions)
        desc_hit = resolve_token(raw_desc_token, tokens, ci_index, ci_collisions)

        name = decode_loc_value(name_hit["raw"]) if name_hit is not None else None
        description = (
            decode_loc_value(desc_hit["raw"]) if desc_hit is not None else None
        )

        record = {
            "kitId": kit_id,
            "token": token,
            "name": name,
            "description": description,
            "nameToken": (
                raw_name_token.strip().lstrip("#") if raw_name_token else None
            ),
            "descriptionToken": (
                raw_desc_token.strip().lstrip("#") if raw_desc_token else None
            ),
            "nameLocKey": name_hit["key"] if name_hit else None,
            "descriptionLocKey": desc_hit["key"] if desc_hit else None,
            "nameMatch": name_hit["match"] if name_hit else None,
            "descriptionMatch": desc_hit["match"] if desc_hit else None,
            "mapped": kit_id in mapped_ids,
            "extracted": kit_id in extracted_ids,
        }
        if name is None or description is None:
            if raw_name_token is None and raw_desc_token is None:
                record["unresolvedReason"] = "no-description-tag-or-string-in-items-game"
            elif name is None:
                record["unresolvedReason"] = "description-tag-token-not-in-localization"
            else:
                record["unresolvedReason"] = (
                    "description-string-token-not-in-localization"
                )
        records[kit_id] = record

        if kit_id in mapped_ids:
            mapped_name = kits_json[kit_id].get("name")
            if mapped_name != token:
                consistency["mappedNameMismatches"].append(
                    {"kitId": kit_id, "kitsJson": mapped_name, "itemsGame": token}
                )
    for kit_id in sorted(mapped_ids - set(records), key=kit_sort_key):
        consistency["mappedNotInPaintKits"].append(kit_id)
    for kit_id in sorted(extracted_ids - mapped_ids, key=kit_sort_key):
        consistency["extractedNotInMapped"].append(kit_id)
    for kit_id in sorted(extracted_ids - set(records), key=kit_sort_key):
        consistency["extractedNotInPaintKits"].append(kit_id)

    paint_kit_token_keys = [
        key for key in tokens if key.lower().startswith("paintkit_")
    ]

    all_ids = set(records)
    summary = {
        "paintKits": len(records),
        "mappedKits": len(mapped_ids),
        "extractedKits": len(extracted_ids),
        "all": build_counts(records, all_ids),
        "mapped": build_counts(records, mapped_ids & all_ids),
        "extracted": build_counts(records, extracted_ids & all_ids),
        "consistency": consistency,
    }

    payload = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "description": (
            "CS2 paint-kit human-readable names and descriptions joined from "
            "items_game.txt description_tag/description_string and "
            "resource/csgo_english.txt; keyed by items_game kitId."
        ),
        "notes": [
            "name is decoded from the items_game description_tag token; "
            "description is decoded from the description_string token.",
            "case-insensitive token matches are flagged via nameMatch/"
            "descriptionMatch and listed in counts.*.caseInsensitive*.",
            "missing tokens stay null; empty localization values stay empty "
            "strings "
            f"({summary['all']['emptyDescriptions']} kits in items_game have an "
            "empty description in csgo_english.txt).",
            "all kits in items_game.txt are included; mapped/extracted flags "
            "mark membership in build/finishes/kits.json and swatch-extracted "
            "folders assets/finishes/<kitId>/swatch.png.",
        ],
        "sources": {
            "itemsGame": {
                "path": rel_path(args.items),
                "bytes": args.items.stat().st_size,
                "sha256": sha256_file(args.items),
                "paintKits": len(records),
            },
            "localization": {
                "path": rel_path(args.localization),
                "language": lang.get("Language"),
                "bytes": args.localization.stat().st_size,
                "sha256": sha256_file(args.localization),
                "tokens": len(tokens),
                "paintKitTokens": len(paint_kit_token_keys),
            },
            "kitsJson": {
                "path": rel_path(args.kits),
                "sha256": sha256_file(args.kits),
                "mapped": len(mapped_ids),
            },
            "extractedDir": {
                "path": rel_path(args.extracted_dir),
                "basis": "directories containing swatch.png",
                "extractedKits": len(extracted_ids),
            },
        },
        "counts": summary,
        "kits": records,
        "byToken": {
            records[kit_id]["token"]: kit_id
            for kit_id in numeric_sorted
            if kit_id in records
        },
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print(f"wrote {args.out} ({args.out.stat().st_size} bytes)")
    for scope in ("all", "mapped", "extracted"):
        c = summary[scope]
        print(
            f"{scope}: total={c['total']} name={c['nameNonEmpty']} "
            f"desc={c['descriptionNonEmpty']} both={c['nameAndNonEmptyDescription']} "
            f"ci_name={len(c['caseInsensitiveNames'])} "
            f"ci_desc={len(c['caseInsensitiveDescriptions'])} "
            f"missing_name={len(c['unresolvedNames'])} "
            f"missing_desc={len(c['unresolvedDescriptions'])} "
            f"empty_desc={len(c['emptyDescriptions'])}"
        )
    if summary["extracted"]["nameAndNonEmptyDescription"] != summary["extracted"]["total"]:
        print("warning: some extracted kits did not resolve a name + description")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
