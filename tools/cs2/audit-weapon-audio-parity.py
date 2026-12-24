#!/usr/bin/env python3
"""Audits per-slot weapon audio coverage and content-hash distinctness.

Reads installed map packs read-only (never writes to the app's maps folder) and reports:
  * per-slot action coverage against the armory contract (guns, zoom guns, knives, grenades)
  * per-slot and global content-hash distinctness (sha256 groups shared across slots/actions)
  * integrity of every referenced source-audio WAV (presence, RIFF/WAVE, size, sha256)
  * optionally (--stage, default build/weapon-audio-parity/stage when present) a before/after
    projection for staged replacement WAVs and armoryAudio patches, validating each staged WAV

Usage:
  python.exe tools/cs2/audit-weapon-audio-parity.py
  python.exe tools/cs2/audit-weapon-audio-parity.py --map de_mirage --stage build/weapon-audio-parity/stage \
      --json build/weapon-audio-parity/audit.json --md build/weapon-audio-parity/audit.md
  python.exe tools/cs2/audit-weapon-audio-parity.py --maps-root <dir> --all-maps --no-stage
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MAPS_ROOT = maps_folder()
DEFAULT_STAGE = ROOT / "build" / "weapon-audio-parity" / "stage"
ACTION_ORDER = ("fire", "secondary", "equip", "reload", "hit", "zoomIn", "zoomOut")
WAV_FILE_RE = re.compile(r"^source-audio/[a-z0-9_.-]+\.wav$")
SHA_RE = re.compile(r"^[a-f0-9]{64}$")
MAX_ACTION_CLIPS = 8
MAX_WAV_BYTES = 8 * 1024 * 1024

# Same slot classes the armory roster / tools/cs2/extract-weapon-audio.py use.
GUN_SLOTS = {0, 1, 32, 43, 44, 45} | set(range(46, 74))
ZOOM_SLOTS = {43, 55, 56, 57, 58, 59}
KNIFE_SLOTS = {12, 33, 34, 35, 36} | set(range(74, 91))
GRENADE_SLOTS = set(range(37, 43))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def is_wav_buffer(path: Path) -> bool:
    try:
        with open(path, "rb") as handle:
            head = handle.read(12)
    except OSError:
        return False
    return len(head) >= 12 and head[0:4] == b"RIFF" and head[8:12] == b"WAVE"


def slot_kind(slot: int) -> str:
    if slot in GRENADE_SLOTS:
        return "grenade"
    if slot in KNIFE_SLOTS:
        return "knife"
    if slot in GUN_SLOTS:
        return "gun"
    return "unknown"


def expected_actions(slot: int) -> tuple:
    kind = slot_kind(slot)
    if kind == "grenade":
        return ("fire", "equip")
    if kind == "knife":
        return ("fire", "secondary", "equip", "hit")
    if kind == "gun":
        actions = ["fire", "equip", "reload"]
        if slot in ZOOM_SLOTS:
            actions.extend(("zoomIn", "zoomOut"))
        return tuple(actions)
    return ()


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def discover_packs(maps_root: Path, only_map: str | None, all_maps: bool) -> list:
    if not maps_root.is_dir():
        raise SystemExit(f"FAIL: maps root not found: {maps_root}")
    packs = []
    for path in sorted(maps_root.iterdir()):
        if not path.is_dir():
            continue
        manifest = path / "map-manifest.json"
        if not manifest.is_file():
            continue
        if only_map and path.name != only_map:
            continue
        if not all_maps and not only_map and not path.name.startswith("de_"):
            continue
        try:
            data = load_json(manifest)
        except Exception as exc:  # noqa: BLE001
            packs.append({"name": path.name, "dir": path, "error": f"cannot parse manifest: {exc}"})
            continue
        audio = data.get("armoryAudio") or []
        if not audio:
            continue
        packs.append({"name": path.name, "dir": path, "dirPath": path, "manifest": data, "audio": audio})
    if only_map and not packs:
        raise SystemExit(f"FAIL: no map pack '{only_map}' with armoryAudio under {maps_root}")
    return packs


def armory_digest(audio: list) -> str:
    canonical = json.dumps(audio, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def collect_rows(audio: list):
    """Flattens armoryAudio into refs and records structure issues without modifying anything."""
    rows = []
    issues = []
    seen_slots = set()
    for entry in audio:
        if not isinstance(entry, dict):
            issues.append("armoryAudio contains a non-object entry")
            continue
        slot = entry.get("slot")
        if not isinstance(slot, int):
            issues.append(f"armoryAudio entry has invalid slot {slot!r}")
            continue
        if slot in seen_slots:
            issues.append(f"armoryAudio has duplicate slot {slot}")
        seen_slots.add(slot)
        for action, clips in entry.items():
            if action == "slot":
                continue
            if action not in ACTION_ORDER:
                issues.append(f"slot {slot}: unknown action key {action!r}")
                continue
            if not isinstance(clips, list):
                issues.append(f"slot {slot} {action}: clips is not an array")
                continue
            if not (1 <= len(clips) <= MAX_ACTION_CLIPS):
                issues.append(f"slot {slot} {action}: {len(clips)} clips outside 1..{MAX_ACTION_CLIPS}")
            for idx, clip in enumerate(clips):
                if not isinstance(clip, dict):
                    issues.append(f"slot {slot} {action}[{idx}]: clip is not an object")
                    continue
                file_ref = clip.get("file")
                sha = clip.get("sha256")
                if not isinstance(file_ref, str) or not WAV_FILE_RE.match(file_ref):
                    issues.append(f"slot {slot} {action}[{idx}]: bad file {file_ref!r}")
                if not isinstance(sha, str) or not SHA_RE.match(sha):
                    issues.append(f"slot {slot} {action}[{idx}]: bad sha256 {sha!r}")
                rows.append({"slot": slot, "action": action, "index": idx,
                             "file": file_ref, "sha256": sha})
    return rows, issues


def verify_pack_files(pack_dir: Path, rows: list, cache: dict) -> dict:
    """Checks each referenced WAV exists, is RIFF/WAVE under 8 MiB, and matches its pinned sha."""
    checked = 0
    missing = []
    bad_shape = []
    oversize = []
    mismatched = []
    for row in rows:
        file_ref = row.get("file")
        sha = row.get("sha256")
        if not isinstance(file_ref, str) or not isinstance(sha, str):
            continue
        checked += 1
        rel_path = file_ref
        if rel_path not in cache:
            path = pack_dir / rel_path
            if not path.is_file():
                cache[rel_path] = {"exists": False}
            else:
                cache[rel_path] = {
                    "exists": True,
                    "bytes": path.stat().st_size,
                    "wav": is_wav_buffer(path),
                    "sha256": sha256_file(path),
                }
        info = cache[rel_path]
        if not info["exists"]:
            missing.append({"slot": row["slot"], "action": row["action"], "file": file_ref})
            continue
        if not info["wav"]:
            bad_shape.append({"slot": row["slot"], "action": row["action"], "file": file_ref})
        if info["bytes"] > MAX_WAV_BYTES:
            oversize.append({"slot": row["slot"], "action": row["action"], "file": file_ref,
                             "bytes": info["bytes"]})
        if info["sha256"] != sha:
            mismatched.append({"slot": row["slot"], "action": row["action"], "file": file_ref,
                               "pinned": sha, "actual": info["sha256"]})
    return {
        "checked": checked, "uniqueFiles": len(cache),
        "missing": missing, "notWav": bad_shape, "oversize": oversize, "shaMismatch": mismatched,
        "ok": not (missing or bad_shape or oversize or mismatched),
    }


def duplicate_groups(rows: list) -> tuple:
    by_hash = collections.defaultdict(list)
    for row in rows:
        if isinstance(row.get("sha256"), str):
            by_hash[row["sha256"]].append(row)
    groups = []
    for sha, refs in by_hash.items():
        if len(refs) < 2:
            continue
        slots = sorted({ref["slot"] for ref in refs})
        actions = sorted({ref["action"] for ref in refs}, key=lambda a: ACTION_ORDER.index(a) if a in ACTION_ORDER else 99)
        files = sorted({ref["file"] for ref in refs if isinstance(ref.get("file"), str)})
        groups.append({
            "sha256": sha, "count": len(refs), "slotCount": len(slots), "slots": slots,
            "actions": actions, "files": files,
            "crossSlot": len(slots) > 1,
            "withinSlotMultiAction": len(slots) == 1 and len(actions) > 1,
            "refs": [{"slot": ref["slot"], "action": ref["action"], "file": ref["file"]} for ref in refs],
        })
    groups.sort(key=lambda g: (-g["count"], -g["slotCount"], g["sha256"]))
    return groups, by_hash


def summarize(rows: list, audio: list, armory_names: dict, pack_dir: Path | None, verify: bool) -> dict:
    groups, by_hash = duplicate_groups(rows)
    unique_hashes = {row["sha256"] for row in rows if isinstance(row.get("sha256"), str)}
    unique_files = {row["file"] for row in rows if isinstance(row.get("file"), str)}
    slots_present = []
    for entry in audio:
        if isinstance(entry, dict) and isinstance(entry.get("slot"), int):
            slots_present.append(entry["slot"])
    slots_present = sorted(set(slots_present))

    # Required slot-action contract across every armory slot represented in the pack.
    required_pairs = []
    missing_pairs = []
    extra_pairs = []
    action_stats = {action: {"required": 0, "present": 0, "missing": [], "refs": 0,
                             "uniqueHashes": set(), "slots": []} for action in ACTION_ORDER}
    per_slot = []
    entry_by_slot = {}
    for entry in audio:
        if isinstance(entry, dict) and isinstance(entry.get("slot"), int):
            entry_by_slot.setdefault(entry["slot"], entry)
    all_slots = sorted(set(slots_present) | (set((armory_names or {}).keys()) if armory_names else set()))
    for slot in all_slots:
        expected = expected_actions(slot)
        entry = entry_by_slot.get(slot)
        present = []
        if isinstance(entry, dict):
            present = [a for a in ACTION_ORDER if isinstance(entry.get(a), list) and entry.get(a)]
        rows_for_slot = [row for row in rows if row["slot"] == slot]
        for action in expected:
            required_pairs.append((slot, action))
            action_stats[action]["required"] += 1
            if action in present:
                action_stats[action]["present"] += 1
                action_stats[action]["slots"].append(slot)
            else:
                action_stats[action]["missing"].append(slot)
                missing_pairs.append({"slot": slot, "action": action})
        for action in present:
            if action not in expected:
                extra_pairs.append({"slot": slot, "action": action})
        slot_rows = rows_for_slot
        for action in present:
            action_rows = [row for row in slot_rows if row["action"] == action]
            action_stats[action]["refs"] += len(action_rows)
            for row in action_rows:
                if isinstance(row.get("sha256"), str):
                    action_stats[action]["uniqueHashes"].add(row["sha256"])
        slot_shas = {row["sha256"] for row in slot_rows if isinstance(row.get("sha256"), str)}
        shared_with_slots = set()
        for sha in slot_shas:
            for ref in by_hash.get(sha, []):
                if ref["slot"] != slot:
                    shared_with_slots.add(ref["slot"])
        action_coverage = []
        for action in present:
            action_rows = [row for row in slot_rows if row["action"] == action]
            action_coverage.append({
                "action": action,
                "clips": len(action_rows),
                "distinctSha": len({row["sha256"] for row in action_rows if isinstance(row.get("sha256"), str)}),
                "files": [row["file"] for row in action_rows],
                "hashes": [row["sha256"] for row in action_rows],
            })
        per_slot.append({
            "slot": slot,
            "name": (armory_names or {}).get(slot, f"slot {slot}"),
            "kind": slot_kind(slot),
            "presentActions": present,
            "expectedActions": list(expected),
            "missingActions": [a for a in expected if a not in present],
            "unexpectedActions": [a for a in present if a not in expected],
            "actions": action_coverage,
            "refs": len(slot_rows),
            "distinctSha": len(slot_shas),
            "distinctFiles": len({row["file"] for row in slot_rows if isinstance(row.get("file"), str)}),
            "distinctRatio": round(len(slot_shas) / len(slot_rows), 4) if slot_rows else 0.0,
            "sharedHashesWithOtherSlots": len({sha for sha in slot_shas
                                               if any(ref["slot"] != slot for ref in by_hash.get(sha, []))}),
            "sharedWithSlots": sorted(shared_with_slots),
            "withinSlotDuplicateActions": [
                {"sha256": sha, "actions": sorted({r["action"] for r in slot_rows if r["sha256"] == sha},
                                                   key=lambda a: ACTION_ORDER.index(a) if a in ACTION_ORDER else 99)}
                for sha in slot_shas
                if len({r["action"] for r in slot_rows if r["sha256"] == sha}) > 1
                or len([r for r in slot_rows if r["sha256"] == sha]) > 1
            ],
        })

    action_summary = {}
    for action, stats in action_stats.items():
        action_summary[action] = {
            "requiredSlots": stats["required"], "presentSlots": stats["present"],
            "missingSlots": stats["missing"], "refs": stats["refs"],
            "uniqueHashes": len(stats["uniqueHashes"]),
        }

    report = {
        "slots": len(slots_present),
        "refs": len(rows),
        "uniqueFiles": len(unique_files),
        "uniqueHashes": len(unique_hashes),
        "duplicateHashGroups": len(groups),
        "refsInDuplicateGroups": sum(g["count"] for g in groups),
        "crossSlotDuplicateGroups": sum(1 for g in groups if g["crossSlot"]),
        "withinSlotMultiActionGroups": sum(1 for g in groups if g["withinSlotMultiAction"]),
        "globalDistinctRatio": round(len(unique_hashes) / len(rows), 4) if rows else 0.0,
        "requiredSlotActions": len(required_pairs),
        "presentRequiredSlotActions": len(required_pairs) - len(missing_pairs),
        "missingRequiredSlotActions": missing_pairs,
        "unexpectedSlotActions": extra_pairs,
        "actions": action_summary,
        "duplicateGroups": groups,
        "perSlot": per_slot,
        "slotsWithAllExpectedActions": sum(1 for s in per_slot if not s["missingActions"]),
        "slotsWithUnexpectedActions": sum(1 for s in per_slot if s["unexpectedActions"]),
    }
    if verify and pack_dir is not None:
        report["fileIntegrity"] = verify_pack_files(pack_dir, rows, {})
    return report


def load_stage(stage_dir: Path) -> dict | None:
    manifest_path = stage_dir / "manifest.json"
    patches_path = stage_dir / "armoryAudio-patches.json"
    if not manifest_path.is_file() and not patches_path.is_file():
        return None
    manifest = load_json(manifest_path) if manifest_path.is_file() else {}
    if patches_path.is_file():
        patches = load_json(patches_path)
    elif isinstance(manifest.get("patches"), list):
        patches = manifest["patches"]
    else:
        patches = []
        for rep in manifest.get("replacements", []):
            entry = next((p for p in patches if p.get("slot") == rep.get("slot")), None)
            if entry is None:
                entry = {"slot": rep.get("slot")}
                patches.append(entry)
            entry[rep.get("action")] = [{"file": c["file"], "sha256": c["sha256"]} for c in rep.get("clips", [])]
    return {"dir": stage_dir, "manifest": manifest, "patches": patches}


def validate_stage(stage: dict) -> dict:
    stage_dir = stage["dir"]
    errors = []
    warnings = []
    files = 0
    total_bytes = 0
    seen_outputs = set()
    for entry in stage["patches"]:
        slot = entry.get("slot")
        for action, clips in entry.items():
            if action == "slot":
                continue
            if action not in ACTION_ORDER:
                errors.append(f"patch slot {slot}: unknown action {action!r}")
                continue
            if not isinstance(clips, list) or not (1 <= len(clips) <= MAX_ACTION_CLIPS):
                errors.append(f"patch slot {slot} {action}: clips outside 1..{MAX_ACTION_CLIPS}")
                continue
            for clip in clips:
                file_ref = clip.get("file")
                sha = clip.get("sha256")
                if not isinstance(file_ref, str) or not WAV_FILE_RE.match(file_ref):
                    errors.append(f"patch slot {slot} {action}: bad file {file_ref!r}")
                    continue
                if not isinstance(sha, str) or not SHA_RE.match(sha):
                    errors.append(f"patch slot {slot} {action} {file_ref}: bad sha256 {sha!r}")
                    continue
                if file_ref in seen_outputs:
                    errors.append(f"duplicate staged output {file_ref}")
                seen_outputs.add(file_ref)
                files += 1
                path = stage_dir / file_ref
                if not path.is_file():
                    errors.append(f"missing staged wav {file_ref}")
                    continue
                size = path.stat().st_size
                total_bytes += size
                if size > MAX_WAV_BYTES:
                    errors.append(f"{file_ref}: {size} bytes exceeds 8 MiB")
                if size < 44 or not is_wav_buffer(path):
                    errors.append(f"{file_ref}: not a RIFF/WAVE buffer")
                if sha256_file(path) != sha:
                    errors.append(f"{file_ref}: sha256 mismatch")
    return {"ok": not errors, "errors": errors, "warnings": warnings,
            "files": files, "bytes": total_bytes, "patchSlots": len(stage["patches"])}


def stage_projection(audio: list, stage: dict, before_summary: dict) -> dict:
    patches_by_slot = {}
    for entry in stage["patches"]:
        slot = entry.get("slot")
        if not isinstance(slot, int):
            continue
        patches_by_slot[slot] = {action: clips for action, clips in entry.items()
                                 if action != "slot" and isinstance(clips, list)}
    replacement_info = {}
    for rep in stage["manifest"].get("replacements", []):
        if isinstance(rep, dict):
            replacement_info[(rep.get("slot"), rep.get("action"))] = rep

    after = []
    applied = []
    for entry in audio:
        if not isinstance(entry, dict):
            after.append(entry)
            continue
        slot = entry.get("slot")
        new_entry = json.loads(json.dumps(entry))
        for action, clips in patches_by_slot.get(slot, {}).items():
            new_entry[action] = [{"file": c["file"], "sha256": c["sha256"]} for c in clips]
            applied.append({"slot": slot, "action": action, "clips": clips})
        after.append(new_entry)
    present_slots = {e.get("slot") for e in audio if isinstance(e, dict)}
    unapplied_slots = sorted(slot for slot in patches_by_slot if slot not in present_slots)

    old_rows, _ = collect_rows(audio)
    new_rows, new_issues = collect_rows(after)
    old_groups, old_by_hash = duplicate_groups(old_rows)
    new_groups, new_by_hash = duplicate_groups(new_rows)
    old_group_by_hash = {g["sha256"]: g for g in old_groups}
    new_group_by_hash = {g["sha256"]: g for g in new_groups}

    changes = []
    for item in applied:
        slot = item["slot"]
        action = item["action"]
        clips = item["clips"]
        old_clips = []
        for entry in audio:
            if isinstance(entry, dict) and entry.get("slot") == slot:
                old_clips = entry.get(action, []) if isinstance(entry.get(action), list) else []
                break
        old_hashes = [c.get("sha256") for c in old_clips if isinstance(c, dict)]
        new_hashes = [c.get("sha256") for c in clips if isinstance(c, dict)]
        old_group_sizes = [old_group_by_hash[h]["count"] if h in old_group_by_hash else 1 for h in old_hashes]
        new_group_sizes = [new_group_by_hash[h]["count"] if h in new_group_by_hash else 1 for h in new_hashes]
        rep = replacement_info.get((slot, action), {})
        source = rep.get("source", {})
        if source.get("kind") == "clip_mix":
            source_desc = f"clip_mix {source.get('clip')} ({len(source.get('layers', []))} event layers)"
        elif source.get("kind") == "sample_bank":
            source_desc = f"sample_bank {source.get('event')}"
        else:
            source_desc = "staged patch"
        changes.append({
            "slot": slot, "action": action,
            "oldClips": [{"file": c.get("file"), "sha256": c.get("sha256")} for c in old_clips if isinstance(c, dict)],
            "newClips": [{"file": c.get("file"), "sha256": c.get("sha256"), "bytes": c.get("bytes")} for c in clips],
            "oldGroupSizes": old_group_sizes, "newGroupSizes": new_group_sizes,
            "oldShared": old_group_sizes and any(size > 1 for size in old_group_sizes),
            "newShared": new_group_sizes and any(size > 1 for size in new_group_sizes),
            "sourceSummary": source_desc,
        })

    # Classify changes in distinctness.
    old_hashes_all = {r["sha256"] for r in old_rows if isinstance(r.get("sha256"), str)}
    new_hashes_all = {r["sha256"] for r in new_rows if isinstance(r.get("sha256"), str)}
    resolved_groups = [g for g in old_groups if g["sha256"] not in {x["sha256"] for x in new_groups}]
    remaining_old_hashes = {h for h in old_hashes_all if h in {r["sha256"] for r in new_rows}}
    remaining_groups = [g for g in new_groups if g["sha256"] in remaining_old_hashes]
    new_collision_groups = [g for g in new_groups if g["sha256"] not in old_hashes_all]

    after_summary = summarize(new_rows, after, {}, None, False)
    return {
        "applied": changes,
        "unappliedPatchSlots": unapplied_slots,
        "before": {
            "slots": before_summary["slots"], "refs": before_summary["refs"],
            "uniqueFiles": before_summary["uniqueFiles"], "uniqueHashes": before_summary["uniqueHashes"],
            "duplicateHashGroups": before_summary["duplicateHashGroups"],
            "refsInDuplicateGroups": before_summary["refsInDuplicateGroups"],
            "crossSlotDuplicateGroups": before_summary["crossSlotDuplicateGroups"],
            "globalDistinctRatio": before_summary["globalDistinctRatio"],
        },
        "after": {
            "slots": after_summary["slots"], "refs": after_summary["refs"],
            "uniqueFiles": after_summary["uniqueFiles"], "uniqueHashes": after_summary["uniqueHashes"],
            "duplicateHashGroups": after_summary["duplicateHashGroups"],
            "refsInDuplicateGroups": after_summary["refsInDuplicateGroups"],
            "crossSlotDuplicateGroups": after_summary["crossSlotDuplicateGroups"],
            "globalDistinctRatio": after_summary["globalDistinctRatio"],
            "missingRequiredSlotActions": after_summary["missingRequiredSlotActions"],
            "issues": new_issues,
            "duplicateGroups": new_groups,
        },
        "resolvedGroups": resolved_groups,
        "remainingGroups": remaining_groups,
        "newCollisionGroups": new_collision_groups,
        "afterArmoryAudio": after,
    }


def fmt_bytes(value: int) -> str:
    if value is None:
        return "—"
    if value >= 1024 * 1024:
        return f"{value / (1024 * 1024):.2f} MiB"
    if value >= 1024:
        return f"{value / 1024:.1f} KiB"
    return f"{value} B"


def render_markdown(result: dict) -> str:
    lines = []
    push = lines.append
    push("# Weapon audio parity audit")
    push("")
    push("Read-only audit of installed map pack `armoryAudio`; no map packs were modified.")
    push("")
    packs = result["packs"]
    primary = result["primary"]
    push("## Packs audited")
    push("")
    push(f"- Maps root: `{result['mapsRoot']}`")
    push(f"- Packs with armoryAudio: {len(packs)}")
    digests = collections.defaultdict(list)
    for pack in packs:
        digests[pack["audioDigest"]].append(pack["name"])
    for digest, names in digests.items():
        push(f"- `armoryAudio` digest `{digest[:16]}…`: {', '.join(names)}")
    if len(digests) > 1:
        push("- **Note:** packs differ in armoryAudio; per-slot detail below covers the primary pack "
             f"`{primary['name']}`. Other digests are summarized in the JSON report.")
    push("")
    summary = primary["summary"]
    push("## Primary pack summary — " + primary["name"])
    push("")
    push(f"- **Slots covered:** {summary['slots']}")
    push(f"- **Audio references:** {summary['refs']} across {summary['uniqueFiles']} unique files")
    push(f"- **Content distinctness:** {summary['uniqueHashes']} unique sha256 / {summary['refs']} refs "
         f"({summary['globalDistinctRatio'] * 100:.1f}%)")
    push(f"- **Duplicate hash groups:** {summary['duplicateHashGroups']} "
         f"({summary['crossSlotDuplicateGroups']} cross-slot, {summary['withinSlotMultiActionGroups']} within-slot) "
         f"— {summary['refsInDuplicateGroups']} refs share content")
    push(f"- **Required slot-action coverage:** {summary['presentRequiredSlotActions']} / "
         f"{summary['requiredSlotActions']} present; missing: {len(summary['missingRequiredSlotActions'])}; "
         f"unexpected actions on slots: {len(summary['unexpectedSlotActions'])}")
    push(f"- **Slots with all expected actions:** {summary['slotsWithAllExpectedActions']} / {summary['slots']}")
    integrity = summary.get("fileIntegrity")
    if integrity:
        push(f"- **File integrity:** {'PASS' if integrity['ok'] else 'FAIL'} — {integrity['checked']} refs / "
             f"{integrity['uniqueFiles']} files checked; missing {len(integrity['missing'])}, "
             f"not-WAV {len(integrity['notWav'])}, oversize {len(integrity['oversize'])}, "
             f"sha mismatches {len(integrity['shaMismatch'])}")
    push("")
    push("### Action coverage matrix")
    push("")
    push("| Action | Required slots | Present | Missing slots | Refs | Unique sha256 |")
    push("| --- | ---: | ---: | --- | ---: | ---: |")
    for action in ACTION_ORDER:
        a = summary["actions"][action]
        missing = ", ".join(str(s) for s in a["missingSlots"]) or "—"
        push(f"| {action} | {a['requiredSlots']} | {a['presentSlots']} | {missing} | {a['refs']} | {a['uniqueHashes']} |")
    push("")
    push("Contract used: guns (slots 0, 1, 32, 43-45, 46-73) require fire/equip/reload; zoom guns "
         "(43, 55-59) also require zoomIn/zoomOut; knives (12, 33-36, 74-90) require fire/secondary/equip/hit; "
         "grenades (37-42) require fire/equip.")
    push("")
    push("## Per-slot action coverage and content-hash distinctness")
    push("")
    push("| Slot | Weapon | Kind | Actions (clips) | Missing | Refs | Distinct sha | Distinct files | Ratio | Hashes shared with other slots |")
    push("| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |")
    for slot in summary["perSlot"]:
        actions = ", ".join(f"{a['action']}×{a['clips']}" for a in slot["actions"]) or "—"
        missing = ", ".join(slot["missingActions"]) or "—"
        shared = ", ".join(str(s) for s in slot["sharedWithSlots"]) or "—"
        push(f"| {slot['slot']} | {slot['name']} | {slot['kind']} | {actions} | {missing} | {slot['refs']} | "
             f"{slot['distinctSha']} | {slot['distinctFiles']} | {slot['distinctRatio']:.2f} | {shared} |")
    push("")
    push("## Duplicate content-hash groups")
    push("")
    push("| sha256 | Refs | Slots | Actions | Files | Scope |")
    push("| --- | ---: | --- | --- | --- | --- |")
    for group in summary["duplicateGroups"]:
        slots = group["slots"]
        slot_text = ", ".join(str(s) for s in slots[:12]) + ("…" if len(slots) > 12 else "")
        files = group["files"]
        file_text = ", ".join(f"`{f.split('/')[-1]}`" for f in files[:5]) + ("…" if len(files) > 5 else "")
        actions = ", ".join(group["actions"])
        scope = "cross-slot" if group["crossSlot"] else ("within-slot actions" if group["withinSlotMultiAction"] else "within-slot")
        push(f"| `{group['sha256'][:16]}…` | {group['count']} | {slot_text} ({len(slots)}) | {actions} | {file_text} | {scope} |")
    push("")
    push("## Staged replacement projection")
    push("")
    stage = result.get("stage")
    if not stage:
        push("_No stage manifest was found/provided._")
        push("")
    else:
        validation = stage["validation"]
        push(f"- Stage directory: `{stage['dir']}`")
        push(f"- Staged patch slots: {validation['patchSlots']}; staged WAVs: {validation['files']} "
             f"({fmt_bytes(validation['bytes'])}, {validation['bytes']:,} bytes); validation: "
             f"{'PASS' if validation['ok'] else 'FAIL'} ({len(validation['errors'])} errors)")
        if validation["errors"]:
            for err in validation["errors"][:10]:
                push(f"  - ERROR: {err}")
        proj = stage["projection"]
        b = proj["before"]
        a = proj["after"]
        push(f"- **Before → after (projected, not installed):** refs {b['refs']} → {a['refs']}; "
             f"unique files {b['uniqueFiles']} → {a['uniqueFiles']}; unique sha256 {b['uniqueHashes']} → "
             f"{a['uniqueHashes']}; distinct ratio {b['globalDistinctRatio'] * 100:.1f}% → "
             f"{a['globalDistinctRatio'] * 100:.1f}%; duplicate hash groups {b['duplicateHashGroups']} → "
             f"{a['duplicateHashGroups']}; cross-slot groups {b['crossSlotDuplicateGroups']} → "
             f"{a['crossSlotDuplicateGroups']}")
        push(f"- Resolved duplicate groups: {len(proj['resolvedGroups'])}; remaining duplicate groups: "
             f"{len(proj['remainingGroups'])}; new collision groups introduced: {len(proj['newCollisionGroups'])}")
        push("")
        push("| Slot | Action | Old sha256 → New sha256 | Old group size → new group size | Source |")
        push("| ---: | --- | --- | --- | --- |")
        for change in proj["applied"]:
            old_h = ", ".join(f"`{c['sha256'][:10]}`" for c in change["oldClips"] if c.get("sha256")) or "—"
            new_h = ", ".join(f"`{c['sha256'][:10]}`" for c in change["newClips"] if c.get("sha256"))
            old_sizes = ",".join(str(x) for x in change["oldGroupSizes"]) or "—"
            new_sizes = ",".join(str(x) for x in change["newGroupSizes"])
            push(f"| {change['slot']} | {change['action']} | {old_h} → {new_h} | {old_sizes} → {new_sizes} | "
                 f"{change['sourceSummary']} |")
        push("")
        pull = proj["after"]["duplicateGroups"]
        push("### Remaining duplicate groups after stage (projected)")
        push("")
        if not pull:
            push("_None._")
        else:
            push("| sha256 | Refs | Slots | Actions | Scope |")
            push("| --- | ---: | --- | --- | --- |")
            for group in pull:
                slots = group["slots"]
                slot_text = ", ".join(str(s) for s in slots[:12]) + ("…" if len(slots) > 12 else "")
                push(f"| `{group['sha256'][:16]}…` | {group['count']} | {slot_text} ({len(slots)}) | "
                     f"{', '.join(group['actions'])} | {'cross-slot' if group['crossSlot'] else 'within-slot'} |")
            push("")
        push("Resolved groups (content no longer shared after applying stage patches):")
        push("")
        for group in proj["resolvedGroups"]:
            push(f"- `{group['sha256'][:16]}…` ({group['count']} refs; slots {', '.join(str(s) for s in group['slots'][:12])}"
                 f"{'…' if len(group['slots']) > 12 else ''}; actions {', '.join(group['actions'])})")
        if not proj["resolvedGroups"]:
            push("- none")
        push("")
    push("## Interpretation notes")
    push("")
    push("- A shared content hash is not automatically a defect: CS2 clips/events can genuinely reuse one sample or event "
         "bank across weapons (for example one shared swish event, one shared draw clip, or zoom-in/out bound to the same "
         "`.vsnd`). Those still count as duplicate content above; the staged-projection section shows which groups are "
         "actually resolved by the game's own sounds.")
    push("- Within-slot duplicate groups with two actions (e.g. zoomIn/zoomOut on SSG 08 and SCAR-20) are flagged "
         "separately because the same real sample is intentionally bound to both actions in `weapons.vdata`.")
    push("- Stage projections are computed in memory from the primary pack's armoryAudio plus the stage patches; no map "
         "pack manifest or WAV is written by this tool.")
    push("")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--maps-root", type=Path, default=DEFAULT_MAPS_ROOT,
                        help="installed maps folder (default: the app's maps folder)")
    parser.add_argument("--map", default=None, help="audit a single pack folder, e.g. de_mirage")
    parser.add_argument("--all-maps", action="store_true",
                        help="include all map packs with armoryAudio (default: de_* packs only)")
    parser.add_argument("--stage", type=Path, default=None,
                        help="staged replacement directory with manifest.json / armoryAudio-patches.json "
                             f"(default {DEFAULT_STAGE} when it exists)")
    parser.add_argument("--no-stage", action="store_true", help="disable staged replacement projection")
    parser.add_argument("--no-verify-files", action="store_true", help="skip reading/hashing referenced WAV files")
    parser.add_argument("--map-detail", default=None, help="pack to use for per-slot detail when several digests exist")
    parser.add_argument("--json", type=Path, default=None, help="write full JSON report to this path")
    parser.add_argument("--md", type=Path, default=None, help="write Markdown report to this path")
    args = parser.parse_args()

    maps_root = args.maps_root if args.maps_root.is_absolute() else (ROOT / args.maps_root)
    maps_root = maps_root.resolve()
    packs = discover_packs(maps_root, args.map, args.all_maps)
    if not packs:
        raise SystemExit(f"FAIL: no map packs with armoryAudio found under {maps_root}")
    out_packs = []
    loaded = []
    for pack in packs:
        if "error" in pack:
            out_packs.append({"name": pack["name"], "error": pack["error"]})
            continue
        audio = pack["audio"]
        digest = armory_digest(audio)
        manifest = pack["manifest"]
        names = {}
        for entry in manifest.get("armory", []):
            if isinstance(entry, dict) and isinstance(entry.get("slot"), int):
                names[entry["slot"]] = entry.get("name") or f"slot {entry['slot']}"
        loaded.append({"name": pack["name"], "dir": pack["dir"], "audio": audio, "digest": digest, "names": names})
        out_packs.append({"name": pack["name"], "armoryAudioEntries": len(audio), "audioDigest": digest})

    if not loaded:
        raise SystemExit("FAIL: no readable packs with armoryAudio")

    # Pick primary pack: explicit --map, else --map-detail if matching, else de_mirage, else first.
    primary = None
    if args.map:
        primary = loaded[0]
    elif args.map_detail:
        primary = next((p for p in loaded if p["name"] == args.map_detail), None)
    if primary is None:
        primary = next((p for p in loaded if p["name"] == "de_mirage"), loaded[0])

    verify = not args.no_verify_files
    rows, issues = collect_rows(primary["audio"])
    summary = summarize(rows, primary["audio"], primary["names"], primary["dir"], verify)
    summary["issues"] = issues

    result = {
        "schema": "strafe-cs2-weapon-audio-audit-1",
        "tool": "tools/cs2/audit-weapon-audio-parity.py",
        "mapsRoot": str(maps_root),
        "packs": out_packs,
        "primary": {"name": primary["name"], "audioDigest": primary["digest"], "summary": summary},
        "stage": None,
    }

    stage_dir = args.stage
    if stage_dir is not None and not stage_dir.is_absolute():
        stage_dir = (ROOT / stage_dir).resolve()
    if stage_dir is None and not args.no_stage and DEFAULT_STAGE.is_dir():
        stage_dir = DEFAULT_STAGE
    exit_code = 0
    if not args.no_stage and stage_dir is not None:
        stage = load_stage(stage_dir)
        if stage is not None:
            validation = validate_stage(stage)
            projection = stage_projection(primary["audio"], stage, summary)
            result["stage"] = {
                "dir": str(stage_dir),
                "validation": validation,
                "projection": {k: v for k, v in projection.items() if k != "afterArmoryAudio"},
            }
            if not validation["ok"]:
                exit_code = 1
    integrity = summary.get("fileIntegrity")
    if integrity and not integrity["ok"]:
        exit_code = 1

    markdown = render_markdown(result)
    if args.json:
        json_path = args.json if args.json.is_absolute() else (ROOT / args.json)
        json_path.parent.mkdir(parents=True, exist_ok=True)
        json_path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if args.md:
        md_path = args.md if args.md.is_absolute() else (ROOT / args.md)
        md_path.parent.mkdir(parents=True, exist_ok=True)
        md_path.write_text(markdown, encoding="utf-8")

    if args.md or args.json:
        print(f"primary={primary['name']} slots={summary['slots']} refs={summary['refs']} "
              f"uniqueHashes={summary['uniqueHashes']} duplicateGroups={summary['duplicateHashGroups']} "
              f"coverage={summary['presentRequiredSlotActions']}/{summary['requiredSlotActions']} "
              f"integrity={'PASS' if not integrity or integrity['ok'] else 'FAIL'}")
        if result["stage"]:
            v = result["stage"]["validation"]
            p = result["stage"]["projection"]
            print(f"stage={stage_dir} patchSlots={v['patchSlots']} stagedWavs={v['files']} "
                  f"validation={'PASS' if v['ok'] else 'FAIL'} "
                  f"uniqueHashes {p['before']['uniqueHashes']}->{p['after']['uniqueHashes']} "
                  f"duplicateGroups {p['before']['duplicateHashGroups']}->{p['after']['duplicateHashGroups']}")
        if args.json:
            print(f"wrote {args.json}")
        if args.md:
            print(f"wrote {args.md}")
    else:
        sys.stdout.write(markdown)
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
