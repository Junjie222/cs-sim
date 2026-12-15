"""Extract the real CS2 viewmodel clip sets for the 28 extra gun slots 46-73.

Slots 46-73 are the extra pistols plus the `cs2Roster` guns installed by
`tools/cs2/prepare-weapon-armory.py`; the slot/stem table below mirrors the gun table in
`tools/cs2/extract-weapon-audio.py`. Each weapon has its own folder of raw `.vnmclip_c`
resources under `animation/anims/viewmodel/` in the CS2 depot. Slot 52 (M4A1-S) shares the
`rifle/rifle_m4a4` clip folder with slot 51 (M4A4), so the 28 slots cover 27 unique folders.

The tool reads the authoritative clip list from `Source2Viewer-CLI.exe --vpk_dir` on the
depot's `pak01_dir.vpk`, including each clip's CRC32, size and archive chunk. For each
weapon folder it extracts every clip into a temporary staging folder and copies only clips
that are not already valid in the output folder (`missing`, wrong size/CRC, or `--force`).
Existing valid files are skipped untouched, so previously extracted clips (for example the
M4A4 set and the knife sets) are preserved byte-for-byte.

If Source 2 Viewer reports a missing `pak01_###.vpk` archive, the tool retries through
`tools/cs2/resolve-export-chunks.mjs` using a private copy of the chunk file list and a
private `exceptions.txt`, mirroring `tools/cs2/extract-finish-textures.py`. It never runs
concurrent DepotDownloader jobs; pass `--no-download` to fail instead of downloading.

Default output is `build/counter-strike-export/viewmodel-raw`:

  animation/anims/viewmodel/<folder>/<clip>.vnmclip_c

A JSON report is written to `build/counter-strike-export/viewmodel-clip-extraction-report.json`
with every slot's expected, extracted, skipped, replaced and still-missing clips.

Usage:
  py -3 tools/cs2/extract-viewmodel-clips.py
  py -3 tools/cs2/extract-viewmodel-clips.py --dry-run
  py -3 tools/cs2/extract-viewmodel-clips.py --only 51,52
  py -3 tools/cs2/extract-viewmodel-clips.py --force --only 46
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zlib
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "build" / "counter-strike-export" / "viewmodel-raw"
DEFAULT_S2V = ROOT / "build" / "counter-strike-export" / "source2viewer-cli" / "Source2Viewer-CLI.exe"
DEFAULT_DEPOT = ROOT / "build" / "counter-strike-export" / "weapon-depot2"
DEFAULT_FILELIST = ROOT / "build" / "counter-strike-export" / "weapon-base-chunks-padded.txt"
DEFAULT_DOWNLOADER = ROOT / "build" / "counter-strike-export" / "depot-downloader" / "DepotDownloader.exe"
DEFAULT_RESOLVER = ROOT / "tools" / "cs2" / "resolve-export-chunks.mjs"
DEFAULT_REPORT = ROOT / "build" / "counter-strike-export" / "viewmodel-clip-extraction-report.json"
DEFAULT_DEPOT_ID = "2347770"

CLIP_ROOT = "animation/anims/viewmodel"
ARCHIVE_RE = re.compile(r"pak01_(\d+)\.vpk")
VPK_DIR_RE = re.compile(
    r"^(?P<path>.+?) crc=0x(?P<crc>[0-9a-fA-F]+) metadatasz=(?P<meta>\d+) "
    r"fnumber=(?P<fnumber>\d+) ofs=0x(?P<offset>[0-9a-fA-F]+) sz=(?P<size>\d+)$"
)

# Append-only slot/stem table shared with src/prepared-catalog.cjs (extraPistols + cs2Roster),
# tools/cs2/prepare-weapon-armory.py and tools/cs2/extract-weapon-audio.py.
#   slot, display name, VPK clip folder under animation/anims/viewmodel/, clip stem suffix
SLOT_STEMS = [
    (46, "Five-SeveN", "pistol/pistol_fiveseven", "fiveseven"),
    (47, "Tec-9", "pistol/pistol_tec9", "tec9"),
    (48, "CZ75-Auto", "pistol/pistol_cz75a", "cz75a"),
    (49, "P2000", "pistol/pistol_hkp2000", "hkp"),
    (50, "R8 Revolver", "pistol/pistol_revolver", "revolver"),
    (51, "M4A4", "rifle/rifle_m4a4", "m4a4"),
    # M4A1-S shares the M4A4 viewmodel set; its silenced reload is reload_silent_m4a4.
    (52, "M4A1-S", "rifle/rifle_m4a4", "m4a4"),
    (53, "Galil AR", "rifle/rifle_galilar", "galilar"),
    (54, "FAMAS", "rifle/rifle_famas", "famas"),
    (55, "SG 553", "rifle/rifle_sg556", "sg556"),
    (56, "AUG", "rifle/rifle_aug", "aug"),
    (57, "SSG 08", "rifle/rifle_ssg08", "ssg08"),
    (58, "G3SG1", "rifle/rifle_g3sg1", "g3sg1"),
    (59, "SCAR-20", "rifle/rifle_scar20", "scar20"),
    (60, "MP9", "rifle/rifle_mp9", "mp9"),
    (61, "MAC-10", "rifle/rifle_mac10", "mac10"),
    (62, "MP7", "rifle/rifle_mp7", "mp7"),
    (63, "MP5-SD", "rifle/rifle_mp5sd", "mp5sd"),
    (64, "UMP-45", "rifle/rifle_ump45", "ump45"),
    (65, "P90", "rifle/rifle_p90", "p90"),
    (66, "PP-Bizon", "rifle/rifle_bizon", "bizon"),
    (67, "Nova", "rifle/rifle_nova", "nova"),
    (68, "XM1014", "rifle/rifle_xm1014", "xm1014"),
    (69, "Sawed-Off", "rifle/rifle_sawedoff", "sawedoff"),
    (70, "MAG-7", "rifle/rifle_mag7", "mag7"),
    (71, "Dual Berettas", "pistol/pistol_elite", "elite"),
    (72, "M249", "rifle/rifle_m249", "m249"),
    (73, "Negev", "rifle/rifle_negev", "negev"),
]


class ExtractionError(RuntimeError):
    pass


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="raw clip output root (default viewmodel-raw)")
    parser.add_argument("--s2v", type=Path, default=DEFAULT_S2V, help="Source2Viewer-CLI.exe")
    parser.add_argument("--depot", type=Path, default=DEFAULT_DEPOT, help="DepotDownloader folder (contains game/csgo)")
    parser.add_argument("--filelist", type=Path, default=DEFAULT_FILELIST, help="VPK chunk file list used by the resolver")
    parser.add_argument("--downloader", type=Path, default=DEFAULT_DOWNLOADER, help="DepotDownloader.exe")
    parser.add_argument("--resolve-script", type=Path, default=DEFAULT_RESOLVER, help="resolve-export-chunks.mjs")
    parser.add_argument("--depot-id", default=DEFAULT_DEPOT_ID, help="Steam depot id passed to DepotDownloader")
    parser.add_argument("--max-rounds", type=int, default=6, help="download/retry rounds for one weapon folder")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="JSON report path")
    parser.add_argument("--only", default="", help="comma-separated slot numbers to process (default: all 46-73)")
    parser.add_argument("--force", action="store_true", help="re-extract clips that already exist and are valid")
    parser.add_argument("--no-download", action="store_true", help="never run DepotDownloader; fail if archives are missing")
    parser.add_argument("--dry-run", action="store_true", help="report present/missing clips without extracting")
    parser.add_argument("--verbose", action="store_true", help="print Source2Viewer and resolver output")
    return parser.parse_args(argv)


def archive_name(fnumber: int) -> str | None:
    """Return the pak01 chunk file for a VPK archive index, or None when stored in dir vpk."""
    if fnumber in (0x7FFF, 0xFFFF):
        return None
    return f"pak01_{fnumber:03d}.vpk"


def verify_clip(path: Path, meta: dict) -> tuple[bool, str]:
    """Check a raw vnmclip_c against the VPK directory size and CRC32."""
    if not path.is_file():
        return False, "missing"
    data = path.read_bytes()
    if len(data) != meta["size"]:
        return False, f"size {len(data)} != {meta['size']}"
    crc = zlib.crc32(data) & 0xFFFFFFFF
    if crc != meta["crc"]:
        return False, f"crc {crc:08x} != {meta['crc']:08x}"
    return True, "ok"


class Extractor:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.out = args.out.resolve()
        self.report_path = args.report.resolve()
        self.s2v = args.s2v.resolve()
        self.depot = args.depot.resolve()
        self.game_dir = self.depot / "game" / "csgo"
        self.vpk_dir = self.game_dir / "pak01_dir.vpk"
        self.downloader = args.downloader.resolve()
        self.resolver = args.resolve_script.resolve()
        self.depot_id = str(args.depot_id)

        self._tmp = tempfile.TemporaryDirectory(prefix="viewmodel-clip-extract-")
        self.work = Path(self._tmp.name)
        self.exceptions = self.work / "exceptions.txt"
        self.chunks = self.work / "chunks.txt"
        self._prepare_filelist(args.filelist.resolve())

        self.errors: list[str] = []
        self.downloads: list[dict] = []
        self.downloaded_archives: list[str] = []
        self.selected_slots = self._select_slots(args.only)

    def close(self) -> None:
        self._tmp.cleanup()

    def _select_slots(self, raw: str) -> list[tuple[int, str, str, str]]:
        if not raw.strip():
            return list(SLOT_STEMS)
        try:
            wanted = {int(value) for value in raw.split(",") if value.strip()}
        except ValueError as error:
            raise ExtractionError(f"--only expects comma-separated slot numbers: {raw!r}") from error
        rows = [row for row in SLOT_STEMS if row[0] in wanted]
        unknown = sorted(wanted - {row[0] for row in rows})
        if unknown:
            raise ExtractionError(f"unknown slot(s) in --only: {', '.join(map(str, unknown))}")
        if not rows:
            raise ExtractionError("--only selected no slots")
        return rows

    def _prepare_filelist(self, source: Path) -> None:
        """Work on a private copy so a run cannot race another export over the shared list."""
        if source.is_file():
            shutil.copyfile(source, self.chunks)
            return
        names = sorted(path.name for path in self.game_dir.glob("pak01_*.vpk")
                       if path.name != "pak01_dir.vpk")
        self.chunks.write_text("".join(f"game/csgo/{name}\n" for name in names), encoding="utf-8")

    def check_inputs(self) -> None:
        if not self.s2v.is_file():
            raise ExtractionError(f"Source2Viewer-CLI not found: {self.s2v}")
        if not self.vpk_dir.is_file():
            raise ExtractionError(f"VPK directory not found: {self.vpk_dir}")
        if not self.downloader.is_file():
            raise ExtractionError(f"DepotDownloader not found: {self.downloader}")
        if not self.resolver.is_file():
            raise ExtractionError(f"resolver not found: {self.resolver}")

    def run(self, command: list[object], cwd: Path | None = None) -> subprocess.CompletedProcess:
        return subprocess.run(
            [str(item) for item in command],
            cwd=str(cwd or self.work),
            capture_output=True,
            text=True,
            errors="replace",
        )

    def archive_ready(self, name: str) -> bool:
        """An archive is usable only when present and not an all-zero placeholder."""
        path = self.game_dir / name
        if not path.is_file():
            return False
        try:
            size = path.stat().st_size
            if size <= 0:
                return False
            with path.open("rb") as handle:
                head = handle.read(65536)
                if not any(head):
                    return False
                handle.seek(max(0, size - 65536))
                tail = handle.read(65536)
                return any(tail)
        except OSError:
            return False

    def list_clips(self) -> dict[str, dict]:
        """Read the VPK directory clip inventory (path -> crc, size, archive)."""
        result = self.run([self.s2v, "-i", self.vpk_dir, "--vpk_dir", "-f", f"{CLIP_ROOT}/"])
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "").strip().splitlines()
            raise ExtractionError(
                f"Source2Viewer --vpk_dir failed ({result.returncode}): {detail[-1] if detail else 'no output'}"
            )
        clips: dict[str, dict] = {}
        unparsed = 0
        for line in result.stdout.splitlines():
            line = line.strip()
            if not line:
                continue
            match = VPK_DIR_RE.match(line)
            if not match:
                if CLIP_ROOT in line:
                    unparsed += 1
                continue
            path = match.group("path").replace("\\", "/")
            if not path.startswith(f"{CLIP_ROOT}/") or not path.endswith(".vnmclip_c"):
                continue
            fnumber = int(match.group("fnumber"))
            clips[path] = {
                "crc": int(match.group("crc"), 16),
                "size": int(match.group("size")),
                "fnumber": fnumber,
                "archive": archive_name(fnumber),
            }
        if not clips:
            raise ExtractionError("Source2Viewer --vpk_dir returned no viewmodel clips")
        if unparsed:
            self.errors.append(f"--vpk_dir: {unparsed} viewmodel line(s) did not match the expected format")
        return clips

    def clips_in_folder(self, index: dict[str, dict], folder: str) -> list[tuple[str, dict]]:
        prefix = f"{CLIP_ROOT}/{folder}/"
        rows = []
        for path, meta in index.items():
            if path.startswith(prefix) and "/" not in path[len(prefix):]:
                rows.append((path, meta))
        return sorted(rows)

    def check_existing(self, relpath: str, meta: dict) -> tuple[str, str]:
        ok, detail = verify_clip(self.out / relpath, meta)
        return ("valid" if ok else ("missing" if detail == "missing" else "invalid")), detail

    def missing_archives_from_exceptions(self) -> list[str]:
        if not self.exceptions.is_file():
            return []
        text = self.exceptions.read_text(encoding="utf-8", errors="replace")
        names = {f"pak01_{int(match):03d}.vpk" for match in ARCHIVE_RE.findall(text)}
        return sorted(names)

    def resolve_missing(self, missing: list[str]) -> bool:
        if not missing:
            return False
        if self.args.no_download:
            self.errors.append(f"missing archives (downloads disabled): {', '.join(missing)}")
            return False
        # Drop zero-filled placeholders so the resolver sees these archives as missing.
        for name in missing:
            path = self.game_dir / name
            if path.is_file() and not self.archive_ready(name):
                try:
                    path.unlink()
                except OSError as error:
                    self.errors.append(f"cannot remove placeholder {name}: {error}")
                    return False
        self.exceptions.write_text(
            "".join(f"missing archive: {name}\n" for name in missing), encoding="utf-8"
        )
        print(f"    fetching missing archive(s) via resolver: {', '.join(missing)}")
        result = self.run(
            [
                "node",
                self.resolver,
                "--depot", self.depot,
                "--filelist", self.chunks,
                "--exceptions", self.exceptions,
                "--downloader", self.downloader,
                "--depot-id", self.depot_id,
                "--rounds", "1",
            ],
            cwd=ROOT,
        )
        if self.args.verbose:
            sys.stderr.write((result.stdout or "") + (result.stderr or ""))
        still = [name for name in missing if not self.archive_ready(name)]
        self.downloads.append(
            {"archives": missing, "resolverExit": result.returncode, "stillMissing": still}
        )
        for name in missing:
            if name not in still and name not in self.downloaded_archives:
                self.downloaded_archives.append(name)
        return not still

    def extract_folder(self, folder: str, expected: list[tuple[str, dict]],
                       needed: list[tuple[str, dict]]) -> tuple[bool, Path | None, list[str]]:
        """Extract one weapon folder into staging, resolving missing archives if needed."""
        label = folder
        needed_rels = [rel for rel, _ in needed]
        folder_archives = sorted({meta["archive"] for _, meta in expected if meta["archive"]})
        last_output = ""
        for attempt in range(1, self.args.max_rounds + 1):
            attempt_dir = self.work / "stage" / f"attempt-{attempt}"
            if attempt_dir.exists():
                shutil.rmtree(attempt_dir)
            attempt_dir.mkdir(parents=True, exist_ok=True)
            self.exceptions.write_text("", encoding="utf-8")
            result = self.run(
                [self.s2v, "-i", self.vpk_dir, "-f", f"{CLIP_ROOT}/{folder}/", "-o", attempt_dir]
            )
            last_output = ((result.stderr or "") + (result.stdout or "")).strip()
            if self.args.verbose and last_output:
                sys.stderr.write(last_output + "\n")

            # Success means every clip that still needs extracting is present and valid in staging.
            failed = []
            for rel, meta in needed:
                ok, detail = verify_clip(attempt_dir / rel, meta)
                if not ok:
                    failed.append(f"{Path(rel).name} ({detail})")
            if not failed:
                return True, attempt_dir, []

            missing = set(self.missing_archives_from_exceptions())
            missing.update(name for name in folder_archives if not self.archive_ready(name))
            if not missing:
                lines = last_output.splitlines()
                detail = lines[-1] if lines else "no output"
                self.errors.append(
                    f"{label}: Source2Viewer exit {result.returncode}, missing in staging: "
                    f"{', '.join(failed[:4])}{'...' if len(failed) > 4 else ''} ({detail})"
                )
                return False, None, failed
            if not self.resolve_missing(sorted(missing)):
                self.errors.append(f"{label}: could not fetch {', '.join(sorted(missing))}")
                return False, None, failed
            if self.args.verbose:
                sys.stderr.write(f"retry {label} after fetching {', '.join(sorted(missing))}\n")
        self.errors.append(f"{label}: gave up after {self.args.max_rounds} download rounds")
        return False, None, ["attempt limit reached"]

    def install_clip(self, staged: Path, target: Path, meta: dict, was_existing: bool) -> tuple[bool, str]:
        """Atomically copy one verified staged clip into the output tree."""
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_name(f".{target.name}.tmp-{os.getpid()}")
        try:
            shutil.copyfile(staged, temporary)
            os.replace(temporary, target)
        except OSError as error:
            try:
                temporary.unlink()
            except OSError:
                pass
            return False, f"copy failed: {error}"
        ok, detail = verify_clip(target, meta)
        if not ok:
            return False, f"post-copy verification failed: {detail}"
        return True, "replaced" if was_existing else "written"

    def run_extraction(self) -> int:
        self.check_inputs()
        self.out.mkdir(parents=True, exist_ok=True)
        index = self.list_clips()

        # Unique folders in slot order; report shared folders such as slot 52 -> rifle_m4a4.
        folder_rows: dict[str, dict] = {}
        for slot, name, folder, stem in self.selected_slots:
            if folder in folder_rows:
                folder_rows[folder]["slots"].append(slot)
                continue
            expected = self.clips_in_folder(index, folder)
            if not expected:
                self.errors.append(f"slot {slot} {name}: VPK has no clips under {CLIP_ROOT}/{folder}/")
            else:
                stems = [Path(rel).name for rel, _ in expected]
                if not any(f"_{stem}.vnmclip_c" in filename for filename in stems):
                    self.errors.append(
                        f"slot {slot} {name}: stem {stem!r} does not occur in {folder} clip names"
                    )
            folder_rows[folder] = {
                "folder": folder,
                "slots": [slot],
                "expected": expected,
            }

        # Unique clip inventory and archive needs across all selected folders.
        unique_expected: dict[str, dict] = {}
        archives_needed: set[str] = set()
        for row in folder_rows.values():
            for rel, meta in row["expected"]:
                unique_expected[rel] = meta
                if meta["archive"]:
                    archives_needed.add(meta["archive"])
        archives_missing_before = sorted(name for name in archives_needed if not self.archive_ready(name))
        archives_needed_sorted = sorted(archives_needed)

        # Snapshot of what exists before any extraction.
        before: dict[str, str] = {}
        before_detail: dict[str, str] = {}
        for rel, meta in unique_expected.items():
            status, detail = self.check_existing(rel, meta)
            before[rel] = status
            before_detail[rel] = detail

        folder_results: dict[str, dict] = {}
        for folder, row in folder_rows.items():
            expected = row["expected"]
            statuses = {}
            needed = []
            skipped = []
            for rel, meta in expected:
                was_valid = before[rel] == "valid"
                if was_valid and not self.args.force:
                    statuses[rel] = ("skipped", None)
                    skipped.append(rel)
                else:
                    statuses[rel] = ("to-extract", "invalid" if (rel in before and before[rel] == "invalid") else "missing")
                    needed.append((rel, meta))
            result = {
                "folder": folder,
                "slots": row["slots"],
                "expected": len(expected),
                "skipped": skipped,
                "extracted": [],
                "replaced": [],
                "remaining_needed": [rel for rel, _ in needed],
                "stage_ok": None,
                "before_invalid": [rel for rel in before if rel.startswith(f"{CLIP_ROOT}/{folder}/") and before[rel] == "invalid"],
            }
            folder_results[folder] = result
            if not needed:
                continue
            if self.args.dry_run:
                continue
            ok, stage_dir, _ = self.extract_folder(folder, expected, needed)
            result["stage_ok"] = ok
            if not ok or stage_dir is None:
                continue
            for rel, meta in needed:
                staged = stage_dir / rel
                ok_stage, detail_stage = verify_clip(staged, meta)
                if not ok_stage:
                    self.errors.append(f"{folder}: staged {Path(rel).name} invalid: {detail_stage}")
                    continue
                target = self.out / rel
                was_existing = target.exists()
                written, outcome = self.install_clip(staged, target, meta, was_existing)
                if not written:
                    self.errors.append(f"{folder}: {Path(rel).name}: {outcome}")
                    continue
                result["extracted"].append(rel)
                if outcome == "replaced" or (was_existing and rel in result["before_invalid"]):
                    result["replaced"].append(rel)

        # Final verification of every expected clip on disk.
        after: dict[str, tuple[str, str]] = {}
        for rel, meta in unique_expected.items():
            ok, detail = verify_clip(self.out / rel, meta)
            after[rel] = ("valid" if ok else ("missing" if detail == "missing" else "invalid"), detail)

        slots_report = []
        for folder, row in folder_rows.items():
            result = folder_results[folder]
            for slot, name, row_folder, row_stem in self.selected_slots:
                if row_folder != folder:
                    continue
                expected = row["expected"]
                before_valid = sum(1 for rel, _ in expected if before[rel] == "valid")
                before_missing = sum(1 for rel, _ in expected if before[rel] == "missing")
                before_invalid = sum(1 for rel, _ in expected if before[rel] == "invalid")
                extracted = list(result["extracted"])
                skipped = list(result["skipped"])
                missing_after = [rel for rel, _ in expected if after[rel][0] != "valid"]
                slots_report.append(
                    {
                        "slot": slot,
                        "name": name,
                        "folder": row_folder,
                        "stem": row_stem,
                        "sharedWith": [other[0] for other in SLOT_STEMS
                                       if other[2] == row_folder and other[0] != slot],
                        "expected": len(expected),
                        "expectedClips": [Path(rel).name for rel, _ in expected],
                        "presentBefore": before_valid,
                        "missingBefore": before_missing,
                        "invalidBefore": before_invalid,
                        "extracted": extracted,
                        "extractedCount": len(extracted),
                        "skipped": skipped,
                        "skippedCount": len(skipped),
                        "replaced": list(result["replaced"]),
                        "missingAfter": missing_after,
                        "missingAfterCount": len(missing_after),
                        "validAfter": len(expected) - len(missing_after),
                    }
                )
        slots_report.sort(key=lambda item: item["slot"])

        extracted_unique = sum(len(result["extracted"]) for result in folder_results.values())
        skipped_unique = sum(len(result["skipped"]) for result in folder_results.values())
        missing_unique = sum(1 for value in after.values() if value[0] != "valid")
        invalid_after_unique = sum(1 for value in after.values() if value[0] == "invalid")
        replaced_unique = sum(len(result["replaced"]) for result in folder_results.values())

        report = {
            "tool": "tools/cs2/extract-viewmodel-clips.py",
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "dryRun": bool(self.args.dry_run),
            "inputs": {
                "output": str(self.out),
                "s2v": str(self.s2v),
                "depot": str(self.depot),
                "vpkDirectory": str(self.vpk_dir),
                "filelist": str(self.args.filelist.resolve()),
                "resolver": str(self.resolver),
                "downloader": str(self.downloader),
            },
            "staging": "per-run temporary directory, cleaned on exit; files are copied atomically into output",
            "expected": {
                "slots": len(slots_report),
                "uniqueFolders": len(folder_rows),
                "uniqueClips": len(unique_expected),
                "archivesNeeded": archives_needed_sorted,
                "archivesMissingBefore": archives_missing_before,
            },
            "archives": {
                "downloaded": list(self.downloaded_archives),
                "resolverRuns": self.downloads,
            },
            "slots": slots_report,
            "totals": {
                "uniqueClips": len(unique_expected),
                "presentBefore": sum(1 for rel in unique_expected if before[rel] == "valid"),
                "missingBefore": sum(1 for rel in unique_expected if before[rel] == "missing"),
                "invalidBefore": sum(1 for rel in unique_expected if before[rel] == "invalid"),
                "extracted": extracted_unique,
                "skipped": skipped_unique,
                "replaced": replaced_unique,
                "missingAfter": missing_unique,
                "invalidAfter": invalid_after_unique,
                "validAfter": sum(1 for value in after.values() if value[0] == "valid"),
            },
            "errors": self.errors,
        }
        self.write_report(report)
        self.print_summary(report)
        if self.args.dry_run:
            return 0 if not self.errors else 1
        return 0 if (not self.errors and missing_unique == 0) else 1

    def write_report(self, report: dict) -> None:
        self.report_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.report_path.with_name(f".{self.report_path.name}.tmp-{os.getpid()}")
        temporary.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, self.report_path)

    def print_summary(self, report: dict) -> None:
        expected = report["expected"]
        print(f"Source2Viewer-CLI: {self.s2v}")
        print(f"VPK directory:     {self.vpk_dir}")
        print(f"output:            {self.out}")
        print(
            f"expected:          {expected['uniqueClips']} clips in {expected['uniqueFolders']} folders "
            f"for {expected['slots']} slot(s)"
        )
        archives = expected["archivesNeeded"]
        missing_before = expected["archivesMissingBefore"]
        print(
            f"archives needed:   {', '.join(archives) or 'none'}"
            + (f" (missing before: {', '.join(missing_before)})" if missing_before else " (all present)")
        )
        if report["dryRun"]:
            print("mode:              dry run (no files written)")
        print("")
        for item in report["slots"]:
            shared = item["sharedWith"]
            shared_note = f" shares with slot {', '.join(map(str, shared))}" if shared else ""
            print(
                f"slot {item['slot']:2d} {item['name']:<14s} {item['folder']:<28s} "
                f"{item['validAfter']:2d}/{item['expected']:2d} valid  "
                f"extracted={item['extractedCount']} skipped={item['skippedCount']} "
                f"missing={item['missingAfterCount']}{shared_note}"
            )
            if item["missingAfter"]:
                names = ", ".join(Path(rel).name for rel in item["missingAfter"])
                print(f"         MISSING: {names}")
        totals = report["totals"]
        print("")
        print(
            f"unique clips: {totals['validAfter']}/{totals['uniqueClips']} valid, "
            f"extracted={totals['extracted']}, skipped={totals['skipped']}, "
            f"replaced={totals['replaced']}, missing={totals['missingAfter']}, "
            f"invalid={totals['invalidAfter']}"
        )
        if self.downloaded_archives:
            print(f"archives downloaded: {', '.join(self.downloaded_archives)}")
        if self.errors:
            print("errors:")
            for error in self.errors:
                print(f"  - {error}")
        print(f"report: {self.report_path}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    extractor = None
    try:
        extractor = Extractor(args)
        return extractor.run_extraction()
    except ExtractionError as error:
        if extractor is not None and extractor.errors:
            for item in extractor.errors:
                print(f"error: {item}", file=sys.stderr)
        print(f"error: {error}", file=sys.stderr)
        return 2
    finally:
        if extractor is not None:
            extractor.close()


if __name__ == "__main__":
    sys.exit(main())
