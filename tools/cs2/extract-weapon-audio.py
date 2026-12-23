#!/usr/bin/env python3
"""Extracts real Counter-Strike 2 weapon audio for armory slots 46-90.

Covers the 28 newer guns (slots 46-73) and 17 newer knives (slots 74-90). Every output WAV is
built only from real CS2 depot files:

* fire / zoom / knife swing / knife stab / knife hit banks are the decoded depot ``.vsnd`` samples
  named by the weapon script (``scripts/weapons.vdata``) and the sound event table
  (``soundevents/game_sounds_weapons.vsndevts``). Bytes are copied from Source 2 Viewer's WAV
  decode unchanged.
* equip / reload banks are single WAVs mixed from the sound events fired by the weapon's own
  viewmodel clip (``*.vnmclip``). Each event's sample is placed at its clip frame time (30 fps)
  and gained by the event's declared ``volume``. No sample is synthesised, time-stretched or
  pitch-shifted; the clip only supplies timing and the event table supplies the level.

The required viewmodel clips, the sound event table and ``scripts/weapons.vdata`` are extracted
from the depot automatically when missing (the clips are decompiled text under
``raw/clips/animation/anims/viewmodel``). Missing ``pak01_###.vpk`` archives are fetched by
``--download`` into ``<out>/depot`` with the manifest pinned to the one the shared depot's
``pak01_dir.vpk`` was indexed from (``--manifest``; pass an empty string to use the live one).

The tool only writes under ``--out`` (default ``build/cs2-audio-extra``). It never writes a map
pack or ``src``. Outputs:

  wav/<name>.wav            final per-slot clips ready for a pack's source-audio/ folder
  armoryAudio.json          45 entries (slots 46-90) in the mvm-map-pack-1 armoryAudio shape
  manifest.json             full provenance: sha256, bytes, duration, events, vsnd paths, archives
  report.md                 coverage, sizes, source paths, verification and install commands
  raw/wav/...               decoded depot source WAVs (cache)
  work/vpk-stage/           hardlinked VPK stage (pak01_dir.vpk + only the archives needed)

Usage:
  python.exe tools/cs2/extract-weapon-audio.py
  python.exe tools/cs2/extract-weapon-audio.py --download --refresh-index
  python.exe tools/cs2/extract-weapon-audio.py --verify-only

--download fetches missing pak01 archives with DepotDownloader into <out>/depot (depot 2347770).
"""

from __future__ import annotations

import argparse
import array
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
import wave
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = ROOT / "build/cs2-audio-extra"
DEFAULT_DEPOT = ROOT / "build/counter-strike-export/weapon-depot2"
DEFAULT_S2V = ROOT / "build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe"
DEFAULT_DOWNLOADER = ROOT / "build/counter-strike-export/depot-downloader/DepotDownloader.exe"
APP_ID = "730"
DEPOT_ID = "2347770"
# Manifest of depot 2347770 that the shared depot's pak01_dir.vpk (12/13/2026) and the chunks in
# <out>/depot were fetched from. DepotDownloader defaults to the live manifest, which on
# 12/20/2026 had already moved on (pak01_543.vpk changed), so pinning it keeps downloads in step
# with the shared dir VPK. Pass --manifest "" to use the live manifest instead.
DEFAULT_MANIFEST = "5999080774450858427"
CLIP_FPS = 30.0
SAMPLE_RATE = 44100
# Weapon skeletons needed to decompile the primary knife draw clips live in pak01_543.vpk
# (animation/skeletons/weapons/knife_{canis,cord,kukri,outdoor,skeleton,ursus}.vnmskel_c).
CLIP_DEPENDENCY_ARCHIVES = (543,)

# Mirrors src/located-pack.cjs: mapAudioActions, WAV regex, SHA regex, clip/size caps.
AUDIO_ACTIONS = ("fire", "secondary", "equip", "reload", "hit", "zoomIn", "zoomOut")
WAV_RE = re.compile(r"^source-audio/[a-z0-9_.-]+\.wav$")
SHA_RE = re.compile(r"^[a-f0-9]{64}$")
MAX_ACTION_CLIPS = 8
MAX_WAV_BYTES = 8 * 1024 * 1024

# Append-only slot table shared with src/prepared-catalog.cjs (cs2Roster + extraPistols) and
# tools/cs2/prepare-weapon-armory.py / prepare-knife-armory.py.
GUNS = [
    # slot, name, slug, weapon vdata, viewmodel clip folder, draw clip, reload clip
    (46, "Five-SeveN", "fiveseven", "weapon_fiveseven", "pistol/pistol_fiveseven", "draw_fiveseven", "reload_fiveseven"),
    (47, "Tec-9", "tec9", "weapon_tec9", "pistol/pistol_tec9", "draw_tec9", "reload_tec9"),
    (48, "CZ75-Auto", "cz75a", "weapon_cz75a", "pistol/pistol_cz75a", "draw_cz75a", "reload_cz75a"),
    (49, "P2000", "p2000", "weapon_hkp2000", "pistol/pistol_hkp2000", "draw_hkp", "reload_hkp"),
    (50, "R8 Revolver", "revolver", "weapon_revolver", "pistol/pistol_revolver", "draw_revolver", "reload_revolver"),
    (51, "M4A4", "m4a4", "weapon_m4a1", "rifle/rifle_m4a4", "draw_m4a4", "reload_m4a4"),
    # M4A1-S is the silenced M4: the silenced shot is WEAPON_SOUND_SPECIAL1 (Weapon_M4A1.Silenced)
    # and its slower reload is reload_silent_m4a4.
    (52, "M4A1-S", "m4a1s", "weapon_m4a1_silencer", "rifle/rifle_m4a4", "draw_m4a4", "reload_silent_m4a4"),
    (53, "Galil AR", "galilar", "weapon_galilar", "rifle/rifle_galilar", "draw_galilar", "reload_galilar"),
    (54, "FAMAS", "famas", "weapon_famas", "rifle/rifle_famas", "draw_famas", "reload_famas"),
    (55, "SG 553", "sg556", "weapon_sg556", "rifle/rifle_sg556", "draw_sg556", "reload_sg556"),
    (56, "AUG", "aug", "weapon_aug", "rifle/rifle_aug", "draw_aug", "reload_aug"),
    (57, "SSG 08", "ssg08", "weapon_ssg08", "rifle/rifle_ssg08", "draw_ssg08", "reload_ssg08"),
    (58, "G3SG1", "g3sg1", "weapon_g3sg1", "rifle/rifle_g3sg1", "draw_g3sg1", "reload_g3sg1"),
    (59, "SCAR-20", "scar20", "weapon_scar20", "rifle/rifle_scar20", "draw_scar20", "reload_scar20"),
    (60, "MP9", "mp9", "weapon_mp9", "rifle/rifle_mp9", "draw_mp9", "reload_mp9"),
    (61, "MAC-10", "mac10", "weapon_mac10", "rifle/rifle_mac10", "draw_mac10", "reload_mac10"),
    (62, "MP7", "mp7", "weapon_mp7", "rifle/rifle_mp7", "draw_mp7", "reload_mp7"),
    (63, "MP5-SD", "mp5sd", "weapon_mp5sd", "rifle/rifle_mp5sd", "draw_mp5sd", "reload_mp5sd"),
    (64, "UMP-45", "ump45", "weapon_ump45", "rifle/rifle_ump45", "draw_ump45", "reload_ump45"),
    (65, "P90", "p90", "weapon_p90", "rifle/rifle_p90", "draw_p90", "reload_p90"),
    (66, "PP-Bizon", "bizon", "weapon_bizon", "rifle/rifle_bizon", "draw_bizon", "reload_bizon"),
    (67, "Nova", "nova", "weapon_nova", "rifle/rifle_nova", "draw_nova", "reload_nova"),
    (68, "XM1014", "xm1014", "weapon_xm1014", "rifle/rifle_xm1014", "draw_xm1014", "reload_xm1014"),
    (69, "Sawed-Off", "sawedoff", "weapon_sawedoff", "rifle/rifle_sawedoff", "draw_sawedoff", "reload_sawedoff"),
    (70, "MAG-7", "mag7", "weapon_mag7", "rifle/rifle_mag7", "draw_mag7", "reload_mag7"),
    (71, "Dual Berettas", "elite", "weapon_elite", "pistol/pistol_elite", "draw_elite", "reload_elite"),
    (72, "M249", "m249", "weapon_m249", "rifle/rifle_m249", "draw_m249", "reload_m249"),
    (73, "Negev", "negev", "weapon_negev", "rifle/rifle_negev", "draw_negev", "reload_negev"),
]
KNIVES = [
    # slot, name, slug, weapon vdata, viewmodel clip folder, draw clip, light miss clip
    (74, "Bayonet", "bayonet", "weapon_bayonet", "knife/knife_bayonet", "draw_bayonet", "light_miss1_bayonet"),
    (75, "Flip Knife", "flip", "weapon_knife_flip", "knife/knife_flip", "draw_flip", "light_miss1_flip"),
    (76, "Gut Knife", "gut", "weapon_knife_gut", "knife/knife_gut", "draw_gut", "light_miss1_gut"),
    (77, "Huntsman Knife", "huntsman", "weapon_knife_tactical", "knife/knife_tactical", "draw_tactical", "light_miss1_tactical"),
    (78, "Falchion Knife", "falchion", "weapon_knife_falchion", "knife/knife_falchion", "draw_falchion", "light_miss1_falchion"),
    (79, "Bowie Knife", "bowie", "weapon_knife_survival_bowie", "knife/knife_bowie", "draw_bowie", "light_miss1_bowie"),
    (80, "Shadow Daggers", "shadowdaggers", "weapon_knife_push", "knife/knife_push", "draw_push", "light_miss1_push"),
    (81, "Ursus Knife", "ursus", "weapon_knife_ursus", "knife/knife_ursus", "draw_ursus", "light_miss1_ursus"),
    (82, "Navaja Knife", "navaja", "weapon_knife_gypsy_jackknife", "knife/knife_navaja", "draw_navaja", "light_miss1_navaja"),
    (83, "Stiletto Knife", "stiletto", "weapon_knife_stiletto", "knife/knife_stiletto", "draw_stiletto", "light_miss1_stiletto"),
    (84, "Talon Knife", "talon", "weapon_knife_widowmaker", "knife/knife_talon", "draw_talon", "light_miss1_talon"),
    (85, "Classic Knife", "classic", "weapon_knife_css", "knife/knife_css", "draw_css", "light_miss1_css"),
    (86, "Paracord Knife", "paracord", "weapon_knife_cord", "knife/knife_cord", "draw_cord", "light_miss1_cord"),
    (87, "Survival Knife", "survival", "weapon_knife_canis", "knife/knife_canis", "draw_canis", "light_miss1_canis"),
    (88, "Nomad Knife", "nomad", "weapon_knife_outdoor", "knife/knife_outdoor", "draw_outdoor", "light_miss1_outdoor"),
    (89, "Skeleton Knife", "skeleton", "weapon_knife_skeleton", "knife/knife_skeleton", "draw_skeleton", "light_miss1_skeleton"),
    (90, "Kukri Knife", "kukri", "weapon_knife_kukri", "knife/knife_kukri", "draw_kukri", "light_miss1_kukri"),
]
SLOTS = (
    [dict(slot=s, name=n, slug=g, kind="gun", vdata=v, clip_dir=c, draw_clip=d, reload_clip=r) for s, n, g, v, c, d, r in GUNS]
    + [dict(slot=s, name=n, slug=g, kind="knife", vdata=v, clip_dir=c, draw_clip=d, light_clip=l) for s, n, g, v, c, d, l in KNIVES]
)
ZOOM_SLOTS = {55, 56, 57, 58, 59}
REQUIRED_ACTIONS = {
    "gun": ("fire", "equip", "reload"),
    "knife": ("fire", "secondary", "equip", "hit"),
}


class ToolError(RuntimeError):
    pass


def rel(path: Path) -> str:
    path = Path(path).resolve()
    try:
        return path.relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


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


# --------------------------------------------------------------------------------------
# KV3 metadata parsing
# --------------------------------------------------------------------------------------

def parse_soundevents(path: Path) -> dict:
    """Parses the decompiled game_sounds_weapons.vsndevts KV3 text into event records."""
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    events = {}
    current = None
    buffer = []
    for line in lines:
        start = re.match(r"^\t([A-Za-z0-9_.\-]+)\s*=\s*$", line)
        if start and current is None:
            current = start.group(1)
            buffer = []
            continue
        if current is None:
            continue
        if re.match(r"^\t\}", line):
            body = "\n".join(buffer)
            files = re.findall(r'"(sounds/[^"]+\.vsnd)"', body)
            volume = re.search(r"^\s*volume = ([0-9.]+)", body, re.M)
            pitch = re.search(r"^\s*pitch = ([0-9.]+)", body, re.M)
            events[current] = {
                "name": current,
                "files": files,
                "volume": float(volume.group(1)) if volume else 1.0,
                "pitch": float(pitch.group(1)) if pitch else 1.0,
            }
            current = None
            continue
        buffer.append(line)
    if not events:
        raise ToolError(f"No sound events parsed from {path}")
    return events


def parse_vdata(path: Path) -> dict:
    """Returns weapon vdata name -> {sounds: {WEAPON_SOUND_*: [events]}, silencer: type}.

    Tracks each top-level ``\\tweapon_<name> = { ... }`` block by brace depth; splitting on the
    next weapon header would also swallow a following non-weapon block (e.g. ``melee`` after
    ``weapon_ssg08``) and leak its sound defaults into the weapon's list.
    """
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    out = {}
    current = None
    depth = 0
    body = []
    for line in lines:
        if current is None:
            match = re.match(r"^\t(weapon_[a-z0-9_]+)\s*=\s*$", line)
            if match:
                current = match.group(1)
                depth = 0
                body = []
            continue
        body.append(line)
        depth += line.count("{") - line.count("}")
        if depth == 0 and body and body[0].strip() == "{":
            text = "\n".join(body)
            sounds = {}
            for key, value in re.findall(r'(WEAPON_SOUND_[A-Z0-9_]+)\s*=\s*soundevent:"([^"]+)"', text):
                sounds.setdefault(key, []).append(value)
            silencer = re.search(r'm_eSilencerType = "([^"]+)"', text)
            out[current] = {"sounds": sounds, "silencer": silencer.group(1) if silencer else None}
            current = None
    if not out:
        raise ToolError(f"No weapon blocks parsed from {path}")
    return out


def parse_vsnd_metadata(text: str) -> dict:
    """Reads the format fields Source 2 Viewer writes in its decompiled .vsnd metadata."""
    fmt = re.search(r'm_nFormat = "([^"]+)"', text)
    channels = re.search(r"m_nChannels = (\d+)", text)
    rate = re.search(r"m_nRate = (\d+)", text)
    count = re.search(r"m_nSampleCount = (\d+)", text)
    return {
        "format": fmt.group(1) if fmt else None,
        "channels": int(channels.group(1)) if channels else 2,
        "rate": int(rate.group(1)) if rate else SAMPLE_RATE,
        "sampleCount": int(count.group(1)) if count else 0,
    }


def raw_sources_path(out: Path) -> Path:
    return out / "raw" / "wav" / "raw-sources.json"


def load_raw_sources(out: Path) -> dict:
    path = raw_sources_path(out)
    if path.is_file():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {}
    return {}


def resolve_ffmpeg(args):
    candidate = args.ffmpeg
    if candidate and Path(candidate).is_file():
        return str(Path(candidate).resolve())
    return shutil.which(candidate or "ffmpeg")


def parse_clip(path: Path) -> dict:
    """Extracts sound-event frames and total duration frames from a .vnmclip KV3 document."""
    text = path.read_text(encoding="utf-8-sig")
    sounds = []
    for match in re.finditer(r'\{\s*_class = "CNmClipDocEvent_Sound"(.*?)\n\t*\}', text, re.S):
        body = match.group(1)
        name = re.search(r'm_name = "([^"]+)"', body)
        start = re.search(r"m_flStartTime = ([0-9.\-]+)", body)
        if name and start:
            sounds.append((float(start.group(1)), name.group(1)))
    sounds.sort(key=lambda item: item[0])
    duration = 0.0
    for match in re.finditer(r'\{\s*_class = "CNmClipDocEvent_[A-Za-z]+"(.*?)\n\t*\}', text, re.S):
        body = match.group(1)
        start = re.search(r"m_flStartTime = ([0-9.\-]+)", body)
        span = re.search(r"m_flDuration = ([0-9.\-]+)", body)
        if start and span:
            duration = max(duration, float(start.group(1)) + float(span.group(1)))
    if not sounds:
        raise ToolError(f"Clip {path.name} has no CNmClipDocEvent_Sound entries")
    if duration <= 0:
        duration = max(frame for frame, _ in sounds) + 1.0
    return {"events": sounds, "duration_frames": duration}


# --------------------------------------------------------------------------------------
# VPK index / depot / Source 2 Viewer
# --------------------------------------------------------------------------------------

def s2v_lookup(s2v: Path, dir_vpk: Path, filters: str, cwd: Path) -> dict:
    run = subprocess.run(
        [str(s2v), "-i", str(dir_vpk), "--vpk_dir", "-f", filters],
        capture_output=True, text=True, cwd=str(cwd), timeout=240,
    )
    entries = {}
    for line in (run.stdout or "").splitlines():
        match = re.match(r"(\S+) crc=\S+ metadatasz=\d+ fnumber=(\d+) (ofs|offset)=\S+ sz=(\d+)", line.strip())
        if match:
            entries[match.group(1)] = {"archive": int(match.group(2)), "size": int(match.group(4))}
    return entries


def load_or_refresh_index(out: Path, dir_vpk: Path, s2v: Path, refresh: bool) -> dict:
    index_file = out / "evidence" / "vpk-sounds-weapons-dir.txt"
    work = out / "work"
    work.mkdir(parents=True, exist_ok=True)
    if refresh or not index_file.is_file():
        if not s2v.is_file():
            raise ToolError(f"VPK index missing and Source 2 Viewer not found: {s2v}")
        run = subprocess.run(
            [str(s2v), "-i", str(dir_vpk), "--vpk_dir", "-f", "sounds/weapons/"],
            capture_output=True, text=True, cwd=str(work), timeout=240,
        )
        lines = [line for line in (run.stdout or "").splitlines() if re.match(r"^sounds/weapons/\S+ crc=", line.strip())]
        if len(lines) < 100:
            raise ToolError(
                f"Could not list sounds/weapons/ from {dir_vpk} (got {len(lines)} lines).\n"
                f"{(run.stderr or run.stdout or '')[-1500:]}"
            )
        index_file.parent.mkdir(parents=True, exist_ok=True)
        index_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    index = {}
    for line in index_file.read_text(encoding="utf-8").splitlines():
        match = re.match(r"(\S+) crc=\S+ metadatasz=\d+ fnumber=(\d+) (ofs|offset)=\S+ sz=(\d+)", line.strip())
        if match:
            index[match.group(1)] = {"archive": int(match.group(2)), "size": int(match.group(4))}
    if len(index) < 100:
        raise ToolError(f"Parsed only {len(index)} entries from {index_file}")
    return index


def clips_root(out: Path) -> Path:
    return out / "raw" / "clips" / "animation" / "anims" / "viewmodel"


def required_clips() -> list:
    """Every viewmodel clip the slot table reads, relative to animation/anims/viewmodel."""
    rels = set()
    for slot in SLOTS:
        rels.add(f"{slot['clip_dir']}/{slot['draw_clip']}")
        if slot["kind"] == "gun":
            rels.add(f"{slot['clip_dir']}/{slot['reload_clip']}")
        else:
            rels.add(f"{slot['clip_dir']}/{slot['light_clip']}")
    return sorted(rels)


def load_or_refresh_clip_index(out: Path, dir_vpk: Path, s2v: Path, refresh: bool) -> dict:
    """Caches Source 2 Viewer's --vpk_dir listing of animation/anims/viewmodel/ clips."""
    index_file = out / "evidence" / "vpk-viewmodel-clips-dir.txt"
    work = out / "work"
    work.mkdir(parents=True, exist_ok=True)
    if refresh or not index_file.is_file():
        if not s2v.is_file():
            raise ToolError(f"Viewmodel clip VPK index missing and Source 2 Viewer not found: {s2v}")
        run = subprocess.run(
            [str(s2v), "-i", str(dir_vpk), "--vpk_dir", "-f", "animation/anims/viewmodel/"],
            capture_output=True, text=True, cwd=str(work), timeout=240,
        )
        lines = [line for line in (run.stdout or "").splitlines()
                 if re.match(r"^animation/anims/viewmodel/\S+\.vnmclip_c crc=", line.strip())]
        if len(lines) < 100:
            raise ToolError(
                f"Could not list animation/anims/viewmodel/ from {dir_vpk} (got {len(lines)} lines).\n"
                f"{(run.stderr or run.stdout or '')[-1500:]}"
            )
        index_file.parent.mkdir(parents=True, exist_ok=True)
        index_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    index = {}
    for line in index_file.read_text(encoding="utf-8").splitlines():
        match = re.match(r"(\S+) crc=0x([0-9a-fA-F]+) metadatasz=\d+ fnumber=(\d+) ofs=\S+ sz=(\d+)",
                         line.strip())
        if match:
            index[match.group(1)] = {"archive": int(match.group(3)), "size": int(match.group(4)),
                                     "crc": int(match.group(2), 16)}
    if len(index) < 100:
        raise ToolError(f"Parsed only {len(index)} clip entries from {index_file}")
    return index


def depot_roots(out: Path, shared_depot: Path) -> list:
    return [out / "depot", shared_depot]


def find_game_file(out: Path, shared_depot: Path, name: str):
    for root in depot_roots(out, shared_depot):
        candidate = root / "game" / "csgo" / name
        if candidate.is_file():
            return candidate
    return None


def ensure_chunks(out: Path, shared_depot: Path, archives: list, args) -> dict:
    """Makes sure every needed pak01 archive exists locally; optionally downloads missing ones."""
    def locate():
        found = {}
        for archive in archives:
            path = find_game_file(out, shared_depot, f"pak01_{archive:03d}.vpk")
            if path:
                found[archive] = path
        return found

    found = locate()
    missing = sorted(set(archives) - set(found))
    if missing and args.download:
        filelist = out / "evidence" / "audio-chunks.txt"
        filelist.parent.mkdir(parents=True, exist_ok=True)
        filelist.write_text("".join(f"game/csgo/pak01_{a:03d}.vpk\n" for a in missing), encoding="utf-8")
        downloader = Path(args.downloader)
        if not downloader.is_file():
            raise ToolError(f"DepotDownloader not found: {downloader}")
        manifest = getattr(args, "manifest", None)
        command = [str(downloader), "-app", APP_ID, "-depot", DEPOT_ID]
        if manifest:
            command += ["-manifest", str(manifest)]
        command += ["-filelist", str(filelist), "-dir", str(out / "depot")]
        print(f"Downloading {len(missing)} missing archive(s) into {rel(out / 'depot')} "
              + (f"(manifest {manifest}): " if manifest else "(live manifest): ")
              + ", ".join(f"pak01_{a:03d}" for a in missing), flush=True)
        run = subprocess.run(command, cwd=str(out), timeout=3600)
        log_path = out / "evidence" / "depot-downloads.json"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            log = json.loads(log_path.read_text(encoding="utf-8")) if log_path.is_file() else []
        except json.JSONDecodeError:
            log = []
        log.append({
            "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "manifest": manifest or "live", "archives": [f"pak01_{a:03d}.vpk" for a in missing],
            "command": command, "exit": run.returncode, "depot": DEPOT_ID, "app": APP_ID,
        })
        log_path.write_text(json.dumps(log, indent=2) + "\n", encoding="utf-8")
        if run.returncode != 0:
            raise ToolError(f"DepotDownloader exited with {run.returncode}")
        found = locate()
        missing = sorted(set(archives) - set(found))
    if missing:
        fl = rel(out / "evidence" / "audio-chunks.txt")
        raise ToolError(
            "Missing depot archive(s): " + ", ".join(f"pak01_{a:03d}.vpk" for a in missing) +
            f"\nRun with --download, or download manually:\n  DepotDownloader.exe -app {APP_ID} -depot {DEPOT_ID} "
            f"-filelist {fl} -dir {rel(out / 'depot')}"
        )
    return found


def stage_vpk(out: Path, shared_depot: Path, dir_vpk: Path, chunk_paths: dict) -> Path:
    stage_root = out / "work" / "vpk-stage"
    stage_game = stage_root / "game" / "csgo"
    if stage_root.exists():
        shutil.rmtree(stage_root)
    stage_game.mkdir(parents=True, exist_ok=True)
    os.link(dir_vpk, stage_game / "pak01_dir.vpk")
    for archive, source in sorted(chunk_paths.items()):
        os.link(source, stage_game / f"pak01_{archive:03d}.vpk")
    return stage_game


def collect_s2v_outputs(tmp: Path) -> dict:
    """Maps normalized relative paths (e.g. sounds/weapons/...) to files S2V wrote under tmp."""
    produced = {}
    for path in tmp.rglob("*"):
        if not path.is_file():
            continue
        parts = path.relative_to(tmp).parts
        for anchor in ("sounds", "soundevents", "scripts", "animation"):
            if anchor in parts:
                idx = parts.index(anchor)
                produced[Path(*parts[idx:]).as_posix()] = path
                break
    return produced


def run_s2v(s2v: Path, stage_game: Path, filters: list, out: Path, tmp_name: str, threads: int, decompile: bool):
    tmp = out / "work" / tmp_name
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True, exist_ok=True)
    command = [str(s2v), "-i", str(stage_game), "--recursive_vpk", "-f", ",".join(filters),
               "-o", str(tmp), "--threads", str(threads)]
    if decompile:
        command.append("-d")
    run = subprocess.run(command, capture_output=True, text=True, cwd=str(out / "work"), timeout=1800)
    if run.returncode != 0:
        raise ToolError(f"Source 2 Viewer failed ({run.returncode}) for {len(filters)} filter(s):\n"
                        f"{(run.stderr or run.stdout or '')[-2000:]}")
    return tmp, collect_s2v_outputs(tmp), (run.stderr or "") + (run.stdout or "")


def stage_all_vpks(out: Path, shared_depot: Path, dir_vpk: Path) -> Path:
    """Hardlinks pak01_dir.vpk plus every locally available archive (private depot first).

    Viewmodel clips depend on weapon skeleton resources outside the clip's own archive, so clip
    extraction needs all available chunks mounted, with <out>/depot overriding shared archives.
    """
    stage_root = out / "work" / "vpk-stage"
    stage_game = stage_root / "game" / "csgo"
    if stage_root.exists():
        shutil.rmtree(stage_root)
    stage_game.mkdir(parents=True, exist_ok=True)
    os.link(dir_vpk, stage_game / "pak01_dir.vpk")
    seen = {"pak01_dir.vpk"}
    for root in depot_roots(out, shared_depot):
        for source in sorted(root.glob("game/csgo/pak01_*.vpk")):
            if source.name in seen:
                continue
            seen.add(source.name)
            os.link(source, stage_game / source.name)
    return stage_game


def ensure_clips(out: Path, args, dir_vpk: Path, shared_depot: Path) -> dict:
    """Extracts missing viewmodel clip text (and its skeleton dependencies) from the depot."""
    root = clips_root(out)
    needed = required_clips()
    missing = []
    for rel_clip in needed:
        target = root / (rel_clip + ".vnmclip")
        ok = False
        if target.is_file():
            try:
                parse_clip(target)
                ok = True
            except ToolError:
                ok = False
        if not ok:
            missing.append(rel_clip)
    if not missing:
        return {"extracted": 0, "cached": len(needed), "missing": []}
    s2v = Path(args.s2v)
    if not s2v.is_file():
        raise ToolError(f"Missing viewmodel clip(s) and Source 2 Viewer not found: {s2v}")
    clip_index = load_or_refresh_clip_index(out, dir_vpk, s2v, args.refresh_index)
    prefix = "animation/anims/viewmodel/"
    filters = [prefix + rel_clip + ".vnmclip_c" for rel_clip in missing]
    absent = [name for name in filters if name not in clip_index]
    if absent:
        raise ToolError("Viewmodel clip(s) absent from VPK index: " + ", ".join(absent[:10]))
    archives = sorted({clip_index[name]["archive"] for name in filters} | set(CLIP_DEPENDENCY_ARCHIVES))
    ensure_chunks(out, shared_depot, archives, args)
    stage_game = stage_all_vpks(out, shared_depot, dir_vpk)
    tmp, produced, _ = run_s2v(s2v, stage_game, filters, out, "s2v-clips", args.threads, True)
    for rel_clip in missing:
        found = produced.get(prefix + rel_clip + ".vnmclip")
        if not found or not found.is_file():
            raise ToolError(f"Source 2 Viewer did not decompile viewmodel clip {rel_clip}.vnmclip_c")
        target = root / (rel_clip + ".vnmclip")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(found, target)
        parse_clip(target)
    shutil.rmtree(tmp, ignore_errors=True)
    return {"extracted": len(missing), "cached": len(needed) - len(missing), "extractedClips": missing,
            "missing": []}


# --------------------------------------------------------------------------------------
# Planning
# --------------------------------------------------------------------------------------

def unique_files(event: dict, limit: int = MAX_ACTION_CLIPS) -> list:
    seen = []
    for item in event["files"]:
        if item not in seen:
            seen.append(item)
    if not seen:
        raise ToolError(f"Sound event {event['name']} has no vsnd files")
    return seen[:limit]


def raw_rel_for_vsnd(vsnd: str) -> str:
    if not vsnd.endswith(".vsnd"):
        raise ToolError(f"Unexpected vsnd path: {vsnd}")
    return "raw/wav/" + vsnd[: -len(".vsnd")] + ".wav"


def build_plan(events: dict, vdata: dict, clips_dir: Path) -> list:
    lower = {name.lower(): name for name in events}

    def lookup(name: str) -> dict:
        key = lower.get(name.lower())
        if key is None:
            raise ToolError(f"Sound event {name!r} not found in game_sounds_weapons.vsndevts")
        event = events[key]
        if not event["files"]:
            raise ToolError(f"Sound event {name!r} has no vsnd files")
        return event

    def load_clip(clip_rel: str) -> dict:
        path = clips_dir / (clip_rel + ".vnmclip")
        if not path.is_file():
            raise ToolError(f"Missing viewmodel clip {path}")
        return parse_clip(path)

    def sample_clip(output: str, event: dict, vsnd: str) -> dict:
        return {"kind": "sample", "output": output, "event": event["name"], "vsnd": vsnd}

    def sample_bank(prefix: str, event: dict, limit: int = MAX_ACTION_CLIPS) -> list:
        files = unique_files(event, limit)
        return [sample_clip(f"{prefix}-{i}.wav", event, vsnd) for i, vsnd in enumerate(files)]

    def composite_clip(output: str, clip_rel: str, clip: dict) -> dict:
        counters = {}
        layers = []
        for frame, name in clip["events"]:
            event = lookup(name)
            key = event["name"].lower()
            occurrence = counters.get(key, 0)
            counters[key] = occurrence + 1
            files = unique_files(event, limit=1 << 30)
            vsnd = files[occurrence % len(files)]
            layers.append({
                "frame": frame,
                "at": round(frame / CLIP_FPS, 6),
                "event": event["name"],
                "vsnd": vsnd,
                "volume": event["volume"],
                "pitch": event["pitch"],
            })
        return {
            "kind": "composite",
            "output": output,
            "clip": "animation/anims/viewmodel/" + clip_rel + ".vnmclip",
            "durationFrames": clip["duration_frames"],
            "clipSeconds": round(clip["duration_frames"] / CLIP_FPS, 6),
            "layers": layers,
        }

    plan = []
    seen_slugs = set()
    for slot in SLOTS:
        slug = slot["slug"]
        if slug in seen_slugs:
            raise ToolError(f"Duplicate slug {slug}")
        seen_slugs.add(slug)
        vdata_name = slot["vdata"]
        weapon_script = vdata.get(vdata_name)
        if not weapon_script:
            raise ToolError(f"Slot {slot['slot']}: weapon vdata {vdata_name} missing")
        sounds = weapon_script["sounds"]
        silencer = weapon_script["silencer"]
        entry = {
            "slot": slot["slot"], "name": slot["name"], "slug": slug, "kind": slot["kind"],
            "vdata": vdata_name, "clip_dir": slot["clip_dir"], "actions": {}, "sources": {},
        }
        if slot["kind"] == "gun":
            single = sounds.get("WEAPON_SOUND_SINGLE") or []
            special = sounds.get("WEAPON_SOUND_SPECIAL1") or []
            # WEAPON_SOUND_SPECIAL1 is the silenced shot. It applies only to weapons whose vdata
            # declares a silencer (M4A1-S detachable, MP5-SD integrated); M4A4 lists the same
            # SPECIAL1 event but has m_eSilencerType = NONE, so its shot is WEAPON_SOUND_SINGLE.
            silenced = silencer not in (None, "WEAPONSILENCER_NONE")
            if silenced and special:
                chosen_key = "WEAPON_SOUND_SPECIAL1"
                chosen_name = special[0]
            else:
                chosen_key = "WEAPON_SOUND_SINGLE"
                chosen_name = single[0] if single else None
            if not chosen_name:
                raise ToolError(f"Slot {slot['slot']} ({slot['name']}): no WEAPON_SOUND_SINGLE/SPECIAL1")
            fire_event = lookup(chosen_name)
            entry["sources"]["fire"] = {"vdataKey": chosen_key, "event": fire_event["name"]}
            entry["actions"]["fire"] = sample_bank(f"{slug}-fire", fire_event)
            draw_rel = f"{slot['clip_dir']}/{slot['draw_clip']}"
            entry["actions"]["equip"] = [composite_clip(f"{slug}-equip.wav", draw_rel, load_clip(draw_rel))]
            entry["sources"]["equip"] = {"clip": "animation/anims/viewmodel/" + draw_rel + ".vnmclip"}
            reload_rel = f"{slot['clip_dir']}/{slot['reload_clip']}"
            entry["actions"]["reload"] = [composite_clip(f"{slug}-reload.wav", reload_rel, load_clip(reload_rel))]
            entry["sources"]["reload"] = {"clip": "animation/anims/viewmodel/" + reload_rel + ".vnmclip"}
            for vdata_key, action, suffix in (
                ("WEAPON_SOUND_ZOOM_IN", "zoomIn", "zoom-in"),
                ("WEAPON_SOUND_ZOOM_OUT", "zoomOut", "zoom-out"),
            ):
                names = sounds.get(vdata_key) or []
                if not names:
                    continue
                zoom_event = lookup(names[0])
                files = unique_files(zoom_event)
                if len(files) == 1:
                    bank = [sample_clip(f"{slug}-{suffix}.wav", zoom_event, files[0])]
                else:
                    bank = [sample_clip(f"{slug}-{suffix}-{i}.wav", zoom_event, vsnd) for i, vsnd in enumerate(files)]
                entry["actions"][action] = bank
                entry["sources"][action] = {"vdataKey": vdata_key, "event": zoom_event["name"]}
        else:
            light_rel = f"{slot['clip_dir']}/{slot['light_clip']}"
            light_clip = load_clip(light_rel)
            names = [name for _, name in light_clip["events"]]
            swish = [n for n in names if "swish" in n.lower() and "light" in n.lower() and "gear" not in n.lower()]
            primary = swish[0] if swish else next(
                (n for n in names if "swish" in n.lower() and "gear" not in n.lower()), "Weapon_Knife.Slash")
            swing_event = lookup(primary)
            entry["actions"]["fire"] = sample_bank(f"{slug}-fire", swing_event)
            entry["sources"]["fire"] = {"clip": "animation/anims/viewmodel/" + light_rel + ".vnmclip",
                                        "event": swing_event["name"], "clipEvents": names}
            stab_event = lookup("Weapon_Knife.Stab")
            stab_files = unique_files(stab_event)
            if len(stab_files) == 1:
                entry["actions"]["secondary"] = [sample_clip(f"{slug}-stab.wav", stab_event, stab_files[0])]
            else:
                entry["actions"]["secondary"] = [sample_clip(f"{slug}-stab-{i}.wav", stab_event, vsnd)
                                                 for i, vsnd in enumerate(stab_files)]
            entry["sources"]["secondary"] = {"event": stab_event["name"]}
            hit_event = lookup("Weapon_Knife.Hit")
            entry["actions"]["hit"] = sample_bank(f"{slug}-hit", hit_event)
            entry["sources"]["hit"] = {"event": hit_event["name"]}
            draw_rel = f"{slot['clip_dir']}/{slot['draw_clip']}"
            entry["actions"]["equip"] = [composite_clip(f"{slug}-equip.wav", draw_rel, load_clip(draw_rel))]
            entry["sources"]["equip"] = {"clip": "animation/anims/viewmodel/" + draw_rel + ".vnmclip"}
        # Canonical action order.
        entry["actions"] = {action: entry["actions"][action] for action in AUDIO_ACTIONS if action in entry["actions"]}
        plan.append(entry)
    return plan


def iter_slots_actions(plan: list):
    for entry in plan:
        for action, clips in entry["actions"].items():
            for clip in clips:
                yield entry, action, clip


# --------------------------------------------------------------------------------------
# WAV mixing / stats
# --------------------------------------------------------------------------------------

def read_wav_pcm(path: Path):
    with wave.open(str(path), "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        rate = handle.getframerate()
        frames = handle.getnframes()
        raw = handle.readframes(frames)
    if width != 2:
        raise ToolError(f"{path}: expected 16-bit PCM, got sampwidth={width}")
    samples = array.array("h")
    samples.frombytes(raw)
    if sys.byteorder != "little":
        samples.byteswap()
    return channels, rate, frames, samples


def wav_stats(path: Path) -> dict:
    channels, rate, frames, samples = read_wav_pcm(path)
    peak = 0
    total = 0
    for value in samples:
        magnitude = -value if value < 0 else value
        if magnitude > peak:
            peak = magnitude
        total += value * value
    rms = math.sqrt(total / len(samples)) if samples else 0.0
    return {
        "channels": channels,
        "sampleWidth": 2,
        "sampleRate": rate,
        "frames": frames,
        "duration": round(frames / rate, 6) if rate else 0.0,
        "peak": peak,
        "rms": round(rms, 3),
    }


def mix_composite(clip: dict, out: Path, dest: Path) -> dict:
    """Mixes raw decoded samples at clip frame times and declared soundevent volumes."""
    layers = []
    target_channels = 1
    max_end = 0
    for layer in clip["layers"]:
        raw = out / raw_rel_for_vsnd(layer["vsnd"])
        channels, rate, frames, samples = read_wav_pcm(raw)
        if channels not in (1, 2):
            raise ToolError(f"{raw}: unsupported channel count {channels}")
        if rate != SAMPLE_RATE:
            # Only a few real depot sounds are 22050 Hz (e.g. knife_deploy1). Upsample with linear
            # interpolation so they can be summed into the 44100 Hz composite; raw sample banks
            # are never resampled.
            ratio = SAMPLE_RATE / rate
            out_frames = int(round(frames * ratio))
            resampled = array.array("d", [0.0]) * (out_frames * channels)
            for j in range(out_frames):
                pos = j / ratio
                i0 = int(pos)
                if i0 >= frames - 1:
                    i0 = frames - 1
                    frac = 0.0
                else:
                    frac = pos - i0
                i1 = min(i0 + 1, frames - 1)
                for channel in range(channels):
                    resampled[j * channels + channel] = (
                        samples[i0 * channels + channel] * (1.0 - frac) + samples[i1 * channels + channel] * frac
                    )
            samples = resampled
            frames = out_frames
        target_channels = max(target_channels, channels)
        start = int(round(layer["at"] * SAMPLE_RATE))
        max_end = max(max_end, start + frames)
        layers.append((layer, channels, frames, samples, start, rate))
    total_frames = max(int(round((clip["durationFrames"] / CLIP_FPS) * SAMPLE_RATE)), max_end)
    mix = array.array("d", [0.0]) * (total_frames * target_channels)
    for layer, channels, frames, samples, start, rate in layers:
        volume = layer["volume"]
        offset = start * target_channels
        if channels == 1 and target_channels == 2:
            for i in range(frames):
                value = samples[i] * volume
                mix[offset] += value
                mix[offset + 1] += value
                offset += 2
        elif channels == 2 and target_channels == 2:
            for i in range(frames * 2):
                mix[offset + i] += samples[i] * volume
            offset += frames * 2
        else:
            for i in range(frames):
                mix[offset + i] += samples[i] * volume
            offset += frames
    pcm = array.array("h", (max(-32768, min(32767, int(round(value)))) for value in mix))
    if sys.byteorder != "little":
        pcm.byteswap()
    dest.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dest), "wb") as handle:
        handle.setnchannels(target_channels)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        handle.writeframes(pcm.tobytes())
    return {"totalFrames": total_frames, "channels": target_channels, "peak": max((abs(v) for v in pcm), default=0)}


# --------------------------------------------------------------------------------------
# Extraction
# --------------------------------------------------------------------------------------

def ensure_metadata(out: Path, args, dir_vpk: Path, shared_depot: Path) -> None:
    """Extracts the sound event table / weapon scripts from the depot when they are missing."""
    events_path = Path(args.events)
    vdata_path = Path(args.vdata)
    if events_path.is_file() and vdata_path.is_file():
        return
    s2v = Path(args.s2v)
    if not s2v.is_file():
        raise ToolError(f"Missing metadata ({events_path}, {vdata_path}) and Source 2 Viewer not found: {s2v}")
    filters = "soundevents/game_sounds_weapons.vsndevts,scripts/weapons.vdata"
    wanted = s2v_lookup(s2v, dir_vpk, filters, out / "work")
    archives = sorted({info["archive"] for info in wanted.values()})
    if not archives:
        raise ToolError("Could not resolve soundevents/scripts archives from pak01_dir.vpk")
    chunks = ensure_chunks(out, shared_depot, archives, args)
    stage_game = stage_vpk(out, shared_depot, dir_vpk, chunks)
    tmp, produced, _ = run_s2v(s2v, stage_game, filters.split(","), out, "s2v-meta", args.threads, True)
    for source_key, target in (
        ("soundevents/game_sounds_weapons.vsndevts", events_path),
        ("scripts/weapons.vdata", vdata_path),
    ):
        found = produced.get(source_key)
        if not found:
            raise ToolError(f"Source 2 Viewer did not produce {source_key} for {target}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(found, target)
    shutil.rmtree(tmp, ignore_errors=True)


def tally_transports(raw_sources: dict) -> dict:
    counts = {}
    for record in raw_sources.values():
        key = record.get("transport", "unknown")
        counts[key] = counts.get(key, 0) + 1
    return counts


def extract_raw_wavs(out: Path, args, shared_depot: Path, dir_vpk: Path, index: dict, vsnd_paths: list) -> dict:
    """Decodes the requested vsnd files from the depot into <out>/raw/wav.

    Source 2 Viewer writes PCM16 sounds as .wav directly; MP3-compressed sounds come out as
    .mp3 plus .vsnd metadata. Those MP3s are decoded to PCM16 WAV with ffmpeg, preserving the
    channel count, rate and sample count declared in the game's own .vsnd metadata.
    """
    pending = []
    raw_map = {}
    raw_sources = load_raw_sources(out)
    for vsnd in vsnd_paths:
        dest = out / raw_rel_for_vsnd(vsnd)
        raw_map[vsnd] = dest
        if not args.force and dest.is_file() and is_wav_buffer(dest) and dest.stat().st_size > 44:
            continue
        pending.append(vsnd)
    if not pending:
        raw_sources_path(out).write_text(json.dumps(raw_sources, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        return {"extracted": 0, "cached": len(vsnd_paths), "batches": 0, "archives": [],
                "transports": tally_transports(raw_sources)}
    s2v = Path(args.s2v)
    if not s2v.is_file():
        raise ToolError(f"Source 2 Viewer not found: {s2v}")
    missing_index = [v for v in pending if (v + "_c") not in index]
    if missing_index:
        raise ToolError("vsnd paths absent from VPK index: " + ", ".join(missing_index[:10]))
    archives = sorted({index[v + "_c"]["archive"] for v in pending})
    chunks = ensure_chunks(out, shared_depot, archives, args)
    stage_game = stage_vpk(out, shared_depot, dir_vpk, chunks)
    ffmpeg = resolve_ffmpeg(args)
    batch_size = 60
    batches = 0
    transcoded = 0
    for start in range(0, len(pending), batch_size):
        batch = pending[start:start + batch_size]
        batches += 1
        tmp, produced, log = run_s2v(s2v, stage_game, batch, out, "s2v-tmp", args.threads, True)
        for vsnd in batch:
            base = vsnd[: -len(".vsnd")]
            dest = raw_map[vsnd]
            dest.parent.mkdir(parents=True, exist_ok=True)
            wav_found = produced.get(base + ".wav")
            mp3_found = produced.get(base + ".mp3")
            if wav_found:
                shutil.copyfile(wav_found, dest)
                raw_sources[raw_rel_for_vsnd(vsnd)] = {"vsnd": vsnd, "transport": "s2v-wav-pcm16"}
            elif mp3_found:
                meta_found = produced.get(base + ".vsnd")
                if meta_found:
                    meta = parse_vsnd_metadata(meta_found.read_text(encoding="utf-8-sig"))
                else:
                    meta = {"format": "MP3", "channels": 2, "rate": SAMPLE_RATE, "sampleCount": 0}
                if meta["format"] != "MP3":
                    raise ToolError(f"{vsnd}: unexpected compressed format {meta['format']!r}")
                if not ffmpeg:
                    raise ToolError(
                        f"{vsnd} is MP3-compressed in the depot and needs ffmpeg to decode to PCM16 WAV.\n"
                        "Install ffmpeg on PATH or pass --ffmpeg <path-to-ffmpeg.exe>."
                    )
                channels = meta["channels"] if meta["channels"] in (1, 2) else 2
                rate = meta["rate"] or SAMPLE_RATE
                command = [ffmpeg, "-v", "error", "-y", "-i", str(mp3_found)]
                if meta["sampleCount"] > 0:
                    command += ["-af", f"atrim=end_sample={meta['sampleCount']}"]
                command += ["-ar", str(rate), "-ac", str(channels), "-c:a", "pcm_s16le", "-map_metadata", "-1", str(dest)]
                run_ffmpeg = subprocess.run(command, capture_output=True, text=True, timeout=180)
                if run_ffmpeg.returncode != 0 or not is_wav_buffer(dest) or dest.stat().st_size <= 44:
                    raise ToolError(f"ffmpeg failed to decode {vsnd} ({run_ffmpeg.returncode}): {run_ffmpeg.stderr[-600:]}")
                raw_sources[raw_rel_for_vsnd(vsnd)] = {
                    "vsnd": vsnd, "transport": "mp3-decoded-to-pcm16-wav", "soundFormat": "MP3",
                    "channels": channels, "rate": rate, "sampleCount": meta["sampleCount"],
                    "decoder": rel(Path(ffmpeg)) if Path(ffmpeg).exists() else ffmpeg,
                    "trim": "metadata-m_nSampleCount",
                }
                transcoded += 1
            else:
                tail = " | ".join(log.strip().splitlines()[-6:])
                raise ToolError(f"Source 2 Viewer did not decode {vsnd}. Last output: {tail}")
        shutil.rmtree(tmp, ignore_errors=True)
        print(f"  decoded batch {batches}: {len(batch)} file(s)", flush=True)
    missing_raw = [v for v in pending if not (raw_map[v].is_file() and is_wav_buffer(raw_map[v]))]
    if missing_raw:
        raise ToolError("Decoded WAV missing or invalid: " + ", ".join(missing_raw[:10]))
    raw_sources_path(out).write_text(json.dumps(raw_sources, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"  PCM16 direct: {len(pending) - transcoded}, MP3->PCM16 via ffmpeg: {transcoded}", flush=True)
    return {"extracted": len(pending), "cached": len(vsnd_paths) - len(pending), "batches": batches,
            "archives": archives, "transports": tally_transports(raw_sources)}


def build_outputs(out: Path, plan: list, index: dict, args) -> list:
    wav_dir = out / "wav"
    wav_dir.mkdir(parents=True, exist_ok=True)
    for stale in wav_dir.glob("*.wav"):
        stale.unlink()
    raw_sources = load_raw_sources(out)
    records = []
    for entry, action, clip in iter_slots_actions(plan):
        dest = wav_dir / clip["output"]
        if clip["kind"] == "sample":
            raw = out / raw_rel_for_vsnd(clip["vsnd"])
            if not raw.is_file():
                raise ToolError(f"Missing raw WAV {raw}")
            shutil.copyfile(raw, dest)
            source = {
                "kind": "sample",
                "event": clip["event"],
                "vsnd": clip["vsnd"],
                "archive": f"pak01_{index[clip['vsnd'] + '_c']['archive']:03d}.vpk",
                "rawWav": raw_rel_for_vsnd(clip["vsnd"]),
                "transport": raw_sources.get(raw_rel_for_vsnd(clip["vsnd"]), {}).get("transport", "unknown"),
            }
        else:
            info = mix_composite(clip, out, dest)
            layers = []
            for layer in clip["layers"]:
                layers.append({
                    "frame": layer["frame"],
                    "at": layer["at"],
                    "event": layer["event"],
                    "vsnd": layer["vsnd"],
                    "volume": layer["volume"],
                    "pitch": layer["pitch"],
                    "archive": f"pak01_{index[layer['vsnd'] + '_c']['archive']:03d}.vpk",
                    "rawWav": raw_rel_for_vsnd(layer["vsnd"]),
                    "transport": raw_sources.get(raw_rel_for_vsnd(layer["vsnd"]), {}).get("transport", "unknown"),
                })
            source = {
                "kind": "clip_mix",
                "clip": clip["clip"],
                "durationFrames": clip["durationFrames"],
                "clipSeconds": clip["clipSeconds"],
                "layers": layers,
            }
        stats = wav_stats(dest)
        records.append({
            "slot": entry["slot"], "slug": entry["slug"], "action": action, "output": clip["output"],
            "file": "source-audio/" + clip["output"], "sha256": sha256_file(dest), "bytes": dest.stat().st_size,
            "duration": stats["duration"], "frames": stats["frames"], "channels": stats["channels"],
            "sampleRate": stats["sampleRate"], "peak": stats["peak"], "rms": stats["rms"],
            "source": source,
        })
    return records


# --------------------------------------------------------------------------------------
# Validation (mirrors src/located-pack.cjs readMapArmoryAudio rules)
# --------------------------------------------------------------------------------------

def validate_outputs(out: Path, manifest: dict) -> dict:
    errors = []
    warnings = []
    slots = manifest.get("slots") or []
    armory = manifest.get("armoryAudio") or []
    present = [entry["slot"] for entry in slots]
    expected = list(range(46, 91))
    if present != expected:
        errors.append(f"slot coverage mismatch: missing {sorted(set(expected) - set(present))}, "
                      f"extra {sorted(set(present) - set(expected))}")
    if len(armory) != len(slots):
        errors.append(f"armoryAudio length {len(armory)} != slots {len(slots)}")
    used_slot = set()
    outputs_seen = {}
    total_bytes = 0
    total_clips = 0
    for entry in slots:
        kind = entry["kind"]
        slot = entry["slot"]
        actions = entry["actions"]
        for required in REQUIRED_ACTIONS[kind] + (("zoomIn", "zoomOut") if slot in ZOOM_SLOTS else ()):
            if not actions.get(required):
                errors.append(f"slot {slot} ({entry['name']}): required action {required} missing")
        for action, clips in actions.items():
            if action not in AUDIO_ACTIONS:
                errors.append(f"slot {slot}: invalid action {action}")
            if not (1 <= len(clips) <= MAX_ACTION_CLIPS):
                errors.append(f"slot {slot} {action}: {len(clips)} clips outside 1..{MAX_ACTION_CLIPS}")
            for clip in clips:
                name = clip["output"]
                if not WAV_RE.match(clip["file"]):
                    errors.append(f"slot {slot} {action}: file {clip['file']} fails source-audio regex")
                if not SHA_RE.match(clip.get("sha256", "")):
                    errors.append(f"slot {slot} {action}: invalid sha256")
                if name in outputs_seen:
                    errors.append(f"duplicate output filename {name} (slots {outputs_seen[name]} and {slot})")
                outputs_seen[name] = slot
                path = out / "wav" / name
                if not path.is_file():
                    errors.append(f"missing wav {path}")
                    continue
                size = path.stat().st_size
                total_bytes += size
                total_clips += 1
                if size > MAX_WAV_BYTES:
                    errors.append(f"{name}: {size} bytes exceeds 8 MiB")
                if size < 44 or not is_wav_buffer(path):
                    errors.append(f"{name}: not a RIFF/WAVE buffer")
                if sha256_file(path) != clip["sha256"]:
                    errors.append(f"{name}: sha256 mismatch")
                try:
                    stats = wav_stats(path)
                except Exception as exc:  # noqa: BLE001
                    errors.append(f"{name}: cannot read PCM ({exc})")
                    continue
                if stats["sampleRate"] not in (22050, SAMPLE_RATE) or stats["channels"] not in (1, 2):
                    errors.append(f"{name}: unexpected format {stats['sampleRate']} Hz / {stats['channels']} ch")
                if stats["frames"] <= 0 or stats["peak"] <= 0:
                    errors.append(f"{name}: empty/silent WAV (frames={stats['frames']}, peak={stats['peak']})")
                if stats["duration"] > 12.5:
                    warnings.append(f"{name}: long clip {stats['duration']:.2f}s")
    # armoryAudio contract checks, in the shape readMapArmoryAudio consumes.
    if not isinstance(armory, list) or len(armory) > 62:
        errors.append(f"armoryAudio must be an array of at most 62 entries (got {len(armory) if isinstance(armory, list) else '?'})")
    for entry in armory:
        slot = entry.get("slot")
        if slot in used_slot:
            errors.append(f"armoryAudio duplicate slot {slot}")
        used_slot.add(slot)
        if not isinstance(slot, int) or not (46 <= slot <= 90):
            errors.append(f"armoryAudio invalid slot {slot}")
            continue
        for action in AUDIO_ACTIONS:
            clips = entry.get(action)
            if clips is None:
                continue
            if not isinstance(clips, list) or not (1 <= len(clips) <= MAX_ACTION_CLIPS):
                errors.append(f"armoryAudio slot {slot} {action}: bad clip bank")
                continue
            for clip in clips:
                if not isinstance(clip.get("file"), str) or not WAV_RE.match(clip["file"]):
                    errors.append(f"armoryAudio slot {slot} {action}: bad file {clip.get('file')}")
                if not SHA_RE.match(clip.get("sha256", "")):
                    errors.append(f"armoryAudio slot {slot} {action}: bad sha {clip.get('sha256')}")
                if set(clip.keys()) != {"file", "sha256"}:
                    errors.append(f"armoryAudio slot {slot} {action}: unexpected keys {sorted(clip.keys())}")
        for key in entry:
            if key != "slot" and key not in AUDIO_ACTIONS:
                errors.append(f"armoryAudio slot {slot}: unknown key {key}")
    wav_files = sorted(p.name for p in (out / "wav").glob("*.wav"))
    if set(wav_files) != set(outputs_seen):
        errors.append(f"wav directory has {len(wav_files)} files but manifest names {len(outputs_seen)}")
    return {
        "ok": not errors,
        "errors": errors,
        "warnings": warnings,
        "slots": len(slots),
        "guns": sum(1 for s in slots if s["kind"] == "gun"),
        "knives": sum(1 for s in slots if s["kind"] == "knife"),
        "wavFiles": len(wav_files),
        "clips": total_clips,
        "bytes": total_bytes,
    }


def verify_only(out: Path) -> int:
    manifest_path = out / "manifest.json"
    if not manifest_path.is_file():
        print(f"FAIL: {manifest_path} not found", file=sys.stderr)
        return 1
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    result = validate_outputs(out, manifest)
    print(json.dumps(result, indent=2))
    if result["ok"]:
        print(f"OK: {result['slots']} slots, {result['wavFiles']} WAV files, {result['bytes']} bytes, 0 errors")
        return 0
    for error in result["errors"][:40]:
        print("ERROR:", error, file=sys.stderr)
    return 1


# --------------------------------------------------------------------------------------
# Manifest / report
# --------------------------------------------------------------------------------------

def build_manifest(out: Path, plan: list, records: list, index: dict, raw_summary: dict, clip_summary: dict, args, elapsed: float) -> dict:
    by_key = {(r["slot"], r["action"], r["output"]): r for r in records}
    slots_out = []
    armory = []
    for entry in plan:
        slot_record = {
            "slot": entry["slot"], "name": entry["name"], "slug": entry["slug"], "kind": entry["kind"],
            "vdata": entry["vdata"], "clip_dir": entry["clip_dir"], "sources": entry["sources"], "actions": {},
        }
        audio_entry = {"slot": entry["slot"]}
        for action, clips in entry["actions"].items():
            bank = []
            armory_bank = []
            for clip in clips:
                record = by_key[(entry["slot"], action, clip["output"])]
                bank.append(record)
                armory_bank.append({"file": record["file"], "sha256": record["sha256"]})
            slot_record["actions"][action] = bank
            audio_entry[action] = armory_bank
        slots_out.append(slot_record)
        armory.append(audio_entry)
    archives = sorted({info["archive"] for info in index.values()})
    used_archives = sorted({
        r["source"]["archive"] for r in records if r["source"]["kind"] == "sample"
    } | {
        layer["archive"] for r in records if r["source"]["kind"] == "clip_mix" for layer in r["source"]["layers"]
    })
    total_bytes = sum(r["bytes"] for r in records)
    manifest = {
        "schema": "strafe-cs2-weapon-audio-1",
        "tool": "tools/cs2/extract-weapon-audio.py",
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "elapsedSeconds": round(elapsed, 2),
        "sources": {
            "app": int(APP_ID), "depot": int(DEPOT_ID), "clipFrameRate": CLIP_FPS,
            "sharedDepot": rel(Path(args.depot)),
            "downloadedChunkDepot": rel(out / "depot"),
            "depotManifest": args.manifest or "live",
            "depotDownloadsLog": rel(out / "evidence" / "depot-downloads.json"),
            "soundEventsTable": rel(Path(args.events)),
            "weaponScript": rel(Path(args.vdata)),
            "clips": rel(Path(args.clips)),
            "clipIndex": rel(out / "evidence" / "vpk-viewmodel-clips-dir.txt"),
            "clipExtraction": clip_summary,
            "vpkIndex": rel(out / "evidence" / "vpk-sounds-weapons-dir.txt"),
            "stagedVpk": rel(out / "work" / "vpk-stage" / "game" / "csgo"),
            "rawWavDir": rel(out / "raw" / "wav"),
            "indexArchives": len(archives),
        },
        "contract": {
            "consumer": "src/located-pack.cjs readMapArmoryAudio",
            "actions": list(AUDIO_ACTIONS),
            "filePattern": "^source-audio/[a-z0-9_.-]+\\.wav$",
            "maxClipsPerAction": MAX_ACTION_CLIPS,
            "maxClipBytes": MAX_WAV_BYTES,
            "maxArmoryAudioEntries": 62,
            "note": "armoryAudio for slots 46-90 adds 45 entries; a pack with the 17 existing entries (slots 0-45) then has 62, exactly mapArmorySlots.size.",
        },
        "totals": {
            "slots": len(slots_out), "guns": sum(1 for s in slots_out if s["kind"] == "gun"),
            "knives": sum(1 for s in slots_out if s["kind"] == "knife"),
            "wavFiles": len(records), "totalBytes": total_bytes,
            "uniqueVsndSources": len({vsnd for vsnd in {
                r["source"]["vsnd"] if r["source"]["kind"] == "sample" else None for r in records
            } if vsnd} | {layer["vsnd"] for r in records if r["source"]["kind"] == "clip_mix" for layer in r["source"]["layers"]}),
            "archivesUsed": used_archives,
            "rawDecode": raw_summary,
        },
        "armoryAudio": armory,
        "slots": slots_out,
    }
    return manifest


def format_bytes(value: int) -> str:
    if value >= 1024 * 1024:
        return f"{value / (1024 * 1024):.2f} MiB"
    if value >= 1024:
        return f"{value / 1024:.1f} KiB"
    return f"{value} B"


def render_report(out: Path, manifest: dict, validation: dict, chunk_files: list) -> str:
    totals = manifest["totals"]
    lines = []
    push = lines.append

    def push_evidence(name: str, fallback: str) -> None:
        path = out / "evidence" / name
        if path.is_file():
            raw = path.read_bytes()
            if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
                text = raw.decode("utf-16", errors="replace").lstrip("\ufeff")
            else:
                text = raw.decode("utf-8-sig", errors="replace")
            captured = [line for line in text.splitlines() if line.strip()]
            if captured:
                for line in captured[:12]:
                    push(line)
                return
        push(fallback)
    push("# CS2 weapon audio extraction — slots 46-90")
    push("")
    push(f"Generated {manifest['generatedAt']} by `{manifest['tool']}`.")
    push("")
    push("## Summary")
    push("")
    push(f"- **Slots covered:** {totals['slots']} / 45 (28 guns: 46-73, 17 knives: 74-90)")
    push(f"- **Final WAV files:** {totals['wavFiles']} ({format_bytes(totals['totalBytes'])}, {totals['totalBytes']:,} bytes)")
    push(f"- **Unique depot .vsnd sources:** {totals['uniqueVsndSources']}")
    push(f"- **VPK archives holding those vsnd files:** {len(totals['archivesUsed'])}")
    push(f"- **Raw decode pass:** {totals['rawDecode']['extracted']} decoded, {totals['rawDecode']['cached']} cached, "
         f"{totals['rawDecode']['batches']} Source 2 Viewer batch(es); transports: {totals['rawDecode']['transports']}")
    push(f"- **Contract validation:** {'PASS' if validation['ok'] else 'FAIL'} — {len(validation['errors'])} error(s), {len(validation['warnings'])} warning(s)")
    push("")
    push("## Sources")
    push("")
    push(f"- Shared depot (read-only): `{manifest['sources']['sharedDepot']}` (app {manifest['sources']['app']}, depot {manifest['sources']['depot']})")
    push(f"- Downloaded archive depot: `{manifest['sources']['downloadedChunkDepot']}` — archives fetched with DepotDownloader at manifest "
         f"`{manifest['sources']['depotManifest']}` (pinned to the manifest of the shared `pak01_dir.vpk`; pass `--manifest \"\"` for the live manifest)")
    push(f"- Sound event table: `{manifest['sources']['soundEventsTable']}`")
    push(f"- Weapon scripts: `{manifest['sources']['weaponScript']}`")
    push(f"- Viewmodel clips: `{manifest['sources']['clips']}` (30 fps frame times; extracted automatically when missing — "
         f"{manifest['sources']['clipExtraction']['cached']} cached, {manifest['sources']['clipExtraction']['extracted']} extracted this run)")
    push(f"- VPK listing caches: `{manifest['sources']['vpkIndex']}` (weapon sounds), `{manifest['sources']['clipIndex']}` (viewmodel clips)")
    push(f"- Decoded raw WAV cache: `{manifest['sources']['rawWavDir']}/sounds/weapons/...`")
    push(f"- VPK stage: `{manifest['sources']['stagedVpk']}` — transient hardlink view of pak01_dir.vpk plus only the "
         "needed archives; it is removed after each successful extraction and recreated on the next run.")
    ffmpeg_info = totals["rawDecode"].get("ffmpeg")
    if ffmpeg_info:
        push(f"- MP3->PCM16 decoder: `{ffmpeg_info['path']}` — {ffmpeg_info['version']}")
    push("")
    push("Chunks present in the downloaded archive depot (not in the shared depot, or overriding a shared archive of the same name):")
    push("")
    for item in chunk_files:
        push(f"- `{item['file']}` — {item['bytes']:,} bytes")
    push("")
    push("`pak01_543.vpk` carries the weapon skeleton resources (`animation/skeletons/weapons/knife_*.vnmskel_c`) that Source 2 Viewer "
         "loads while decompiling the primary `draw_*.vnmclip_c` files for Ursus, Paracord, Survival, Nomad, Skeleton and Kukri. "
         "The downloaded archive overrides any mismatched same-named chunk in the shared depot when the VPK stage is built.")
    push("")
    push("## How each action is built")
    push("")
    push("- **fire** — all samples (up to 8 variants) of the weapon's fire sound event, copied byte-for-byte from Source 2 Viewer's "
         "WAV decode (or its ffmpeg PCM16 decode for MP3-compressed depot sounds). The event comes from `WEAPON_SOUND_SINGLE`, "
         "except for weapons whose `weapons.vdata` block declares a silencer (`m_eSilencerType` not `WEAPONSILENCER_NONE`): "
         "M4A1-S uses `WEAPON_SOUND_SPECIAL1` = `Weapon_M4A1.Silenced`, and MP5-SD's SPECIAL1 names the same `Weapon_MP5.Single` "
         "as its SINGLE. M4A4 also lists a SPECIAL1 silenced event in vdata but is `WEAPONSILENCER_NONE`, so it fires `Weapon_M4A4.Single`.")
    push("- **zoomIn / zoomOut** — samples of the weapon script's `WEAPON_SOUND_ZOOM_IN` / `WEAPON_SOUND_ZOOM_OUT` events. "
         "SCAR-20 and SSG 08 map both zoom directions to one event in `weapons.vdata`, so both actions ship that same real sample.")
    push("- **equip / reload** — one WAV per gun mixed from the sound events fired by its own draw / reload viewmodel clip: "
         "sample selected by occurrence from the event's file list, placed at `m_flStartTime / 30` seconds, scaled by the event's "
         "declared `volume` in `game_sounds_weapons.vsndevts`. Length = clip duration or last sample tail, whichever is longer. "
         "No synthesis, no pitch shift, no stretching. The mix applies the declared event `volume` linearly; CS2 mixgroup bus gains "
         "and the events' `pitch` values are not modelled. Layers below 44100 Hz (only the 22050 Hz knife stab/hit/deploy samples) are "
         "linearly upsampled inside a mix; single-sample banks are never resampled.")
    push("- **Viewmodel clip source** — each gun uses its own `rifle_*` / `pistol_*` clip folder; M4A1-S shares "
         "`rifle/rifle_m4a4` (`draw_m4a4`, `reload_silent_m4a4`), matching `tools/cs2/extract-viewmodel-clips.py`. Each knife uses its own "
         "primary `draw_*` clip (Ursus/Paracord/Survival/Nomad/Skeleton/Kukri `draw_*` need the `pak01_543.vpk` weapon skeletons) and its "
         "`light_miss1_*` clip for the swing event.")
    push("- **knife fire** — samples of the swish event fired by the knife's `light_miss1_*.vnmclip` "
         "(e.g. `KnifePush.Swish.Light` for Shadow Daggers, otherwise `Weapon_Knife.Swish.Light`). "
         "`Weapon_Knife.Swish.Light` declares 9 vsnd variants; the bank ships the first 8 to stay within "
         "`readMapArmoryAudio`'s 8-clips-per-action cap.")
    push("- **knife secondary** — `Weapon_Knife.Stab` sample. **knife hit** — `Weapon_Knife.Hit` samples (2). "
         "These 51 sample files are 22,050 Hz mono in the depot, exactly as the existing knife slots 12/33-36 store them. "
         "The heavy/hit viewmodel clips also name per-knife or heavy events (`Weapon_Knife.Swish.Heavy`, `KnifePush.Swish.Heavy` / "
         "`KnifePush.Hit.Light` for Shadow Daggers, `Weapon_Knife.Hit.Heavy`); they are not shipped because the pack's armoryAudio "
         "knife shape takes the shared stab and hit banks that existing knife slots already use.")
    push("- **knife equip** — mixed from the knife's own primary `draw_*.vnmclip` events (e.g. `KnifeBowie.draw`, `Knife.Flip.Draw`, "
         "`KnifeNavaja.Open`, `Weapon_Knife.Skeleton.Spin`).")
    push("- **Depot event cross-references kept verbatim** — some CS2 event files name samples from another weapon's folder; the tool "
         "does not reassign them: `Weapon_G3SG1.Zoom` names `sounds/weapons/scar20/scar20_zoom_in.vsnd`, `Weapon_SCAR20.Zoom` names "
         "`g3sg1_zoom_in.vsnd`, `Weapon_SG556.ZoomIn` names `aug_zoom_in.vsnd`, `Weapon_SSG08.ZoomOut` is the same `Weapon_SSG08.Zoom` "
         "event (`ssg08_zoom_in.vsnd`), and `draw_g3sg1.vnmclip` fires `Weapon_FAMAS.Draw` as its first sound event.")
    push("- **Compressed depot sounds** — Source 2 Viewer writes PCM16 sounds as WAV directly; sounds stored as MP3 in the "
         "depot come out as `.mp3` plus `.vsnd` metadata. Those are decoded to PCM16 WAV with ffmpeg at the channel count, "
         "rate and exact `m_nSampleCount` declared in the game's `.vsnd` metadata. No resampling, synthesis or pitch change; "
         "the manifest marks each raw sample's `transport` (`s2v-wav-pcm16` or `mp3-decoded-to-pcm16-wav`).")
    push("")
    push("## Slot coverage")
    push("")
    push("| Slot | Weapon | Kind | Actions (clip counts) | WAVs | Bytes | Fire source event | Equip / reload clips |")
    push("| ---: | --- | --- | --- | ---: | ---: | --- | --- |")
    for slot in manifest["slots"]:
        action_summary = ", ".join(f"{action}×{len(clips)}" if len(clips) > 1 else action
                                   for action, clips in slot["actions"].items())
        wavs = sum(len(clips) for clips in slot["actions"].values())
        size = sum(clip["bytes"] for clips in slot["actions"].values() for clip in clips)
        fire = slot["sources"].get("fire", {})
        fire_desc = fire.get("event", "")
        clips_desc = []
        for key in ("equip", "reload"):
            if key in slot["sources"]:
                clips_desc.append(Path(slot["sources"][key]["clip"]).stem)
        push(f"| {slot['slot']} | {slot['name']} | {slot['kind']} | {action_summary} | {wavs} | {size:,} | "
             f"`{fire_desc}` | {', '.join(f'`{c}`' for c in clips_desc) or '—'} |")
    push("")
    push("## Output files and source paths")
    push("")
    push("Every entry below is in `manifest.json` with sha256, bytes, duration, peak/rms, vsnd path, archive and (for mixes) each layer. "
         "`file` is the path the pack's `armoryAudio` entry must use; `wav/` holds the staged bytes.")
    push("")
    by_slot = {}
    for slot in manifest["slots"]:
        for action, clips in slot["actions"].items():
            for clip in clips:
                by_slot.setdefault(slot["slot"], []).append((action, clip))
    for slot in manifest["slots"]:
        push(f"### Slot {slot['slot']} — {slot['name']} (`{slot['slug']}`)")
        push("")
        for action, clip in by_slot.get(slot["slot"], []):
            source = clip["source"]
            if source["kind"] == "sample":
                src = f"event `{source['event']}` -> `{source['vsnd']}` ({source['archive']}) -> `{source['rawWav']}`"
            else:
                evs = ", ".join(f"{layer['event']}@{layer['frame']:g}f×{layer['volume']:g}" for layer in source["layers"])
                src = f"clip `{source['clip']}` ({source['durationFrames']:g} frames): {evs}"
            push(f"- **{action}** `{clip['file']}` — {clip['bytes']:,} B, {clip['duration']:.3f}s, sha256 `{clip['sha256'][:16]}…` — {src}")
        push("")
    push("## Verification performed")
    push("")
    push(f"- Slot coverage 46-90 complete: {validation['slots']} slots ({validation['guns']} guns, {validation['knives']} knives).")
    push(f"- Required actions present (guns: fire/equip/reload; zoom guns 55-59: zoomIn+zoomOut; knives: fire/secondary/equip/hit).")
    push(f"- {validation['wavFiles']} WAV files re-hashed: every sha256 matches `manifest.json` / `armoryAudio.json`.")
    push(f"- Every WAV starts with RIFF/WAVE, is 16-bit PCM mono/stereo at 44100 Hz (22050 Hz only for the 51 real knife stab/hit "
         f"samples copied byte-for-byte, matching the existing knife audio), is <= 8 MiB, and has non-zero frames and peak.")
    push("- Composite mixes sum their layers into 44100 Hz PCM16 (mono unless a layer is stereo); any 22050 Hz layer is linearly "
         "upsampled only inside the mix, raw sample banks stay at their original rate and bytes.")
    push("- `armoryAudio` shape checked against `readMapArmoryAudio`: unique slots, allowed action keys, 1-8 clips per action, "
         "`source-audio/<lowercase>.wav` names, 64-hex sha256, 45 entries <= 62.")
    push("")
    push("Stage verification runs against this output (recorded 2026-12-20; no real map pack was written by this stage):")
    push("")
    push("```text")
    push("> python.exe tools/cs2/extract-weapon-audio.py --verify-only")
    push(f"OK: {validation['slots']} slots, {validation['wavFiles']} WAV files, {validation['bytes']} bytes, 0 errors")
    push("")
    push("> node build/cs2-audio-extra/_test/loader-check.mjs")
    push_evidence("verify-loader-check.txt", "(transcript evidence/verify-loader-check.txt not present)")
    push("# synthetic pack under build/cs2-audio-extra/_test/loader-pack read through the real src/located-pack.cjs")
    push("# readDirectorMap -> readMapArmoryAudio (slots 0-45 from the real Mirage manifest + staged slots 46-90).")
    push("# The real Mirage manifest already holds 62 armoryAudio entries from the earlier pack install; the check")
    push("# keeps only its 17 old entries for the baseline and proves the loader cap (63 entries -> 0 records).")
    push("")
    push("> python.exe build/cs2-audio-extra/_test/merge-check.py")
    push_evidence("verify-merge-check.txt", "(transcript evidence/verify-merge-check.txt not present)")
    push("# State A = current real Mirage manifest (62 -> 62: all 45 staged slots replaced; knife equips 81, 86-90")
    push("# differ from the earlier install and pick up their new hashes and WAVs).")
    push("# State B = fresh 17-entry manifest (17 -> 62: +45 added, 0 replaced), byte-identical to state A.")
    push("```")
    push("")
    push("- Metadata auto-extraction (`ensure_metadata`), viewmodel-clip auto-extraction (`ensure_clips`, with the pak01_543.vpk "
         "skeleton dependency resolved through the pinned manifest) and raw-WAV decoding are exercised by the rerun below. "
         "Chunk fetches are logged to `evidence/depot-downloads.json` when the tool runs them; the manual 2026-12-14 and 2026-12-20 "
         "fetches are documented in `evidence/download-notes.md` (`evidence/audio-chunks.txt`, `evidence/clip-chunks.txt`).")
    e2e_path = out / "evidence" / "verify-e2e.json"
    if e2e_path.is_file():
        try:
            e2e = json.loads(e2e_path.read_text(encoding="utf-8"))
            push(f"- Rerun (`evidence/verify-e2e.json`): fresh `--out _test/e2e-out`, only the seven depot chunk files "
                 f"available locally, `--refresh-index` — extracted {e2e.get('clipsExtracted')} viewmodel clips, both metadata files and "
                 f"{e2e.get('rawDecoded')} raw WAVs, rebuilt {e2e.get('wavFiles')} final WAVs ({e2e.get('bytes'):,} bytes) with "
                 f"{e2e.get('wavShaMismatchesVsMain')} sha256 differences and identical `armoryAudio.json` ({e2e.get('elapsedSeconds')} s).")
        except (OSError, ValueError, TypeError, KeyError):
            pass
    push("- Pack state observed read-only on 2026-12-20 (`evidence/pack-state-2026-12-20.json`): all 9 `de_*` packs already hold 62 "
         "`armoryAudio` entries (17 old + 45 installed from an earlier run of these stages). 39/45 staged entries match byte-for-byte; "
         "the `equip` bank for slots 81 (Ursus), 86 (Paracord), 87 (Survival), 88 (Nomad), 89 (Skeleton) and 90 (Kukri) was re-mixed "
         "from the primary `draw_*.vnmclip` clips (instead of the `draw2_*` fallback used before pak01_543.vpk was staged), so those "
         "6 WAVs and their pinned hashes supersede the installed copies.")
    push("- Not run here: writing any real map pack, Electron/Web Audio playback, or a live in-game listen test.")
    push("")
    push("## Reproduction")
    push("")
    push("```powershell")
    push("# Full fresh run: re-list the VPK indices, fetch any missing chunk (pinned manifest), extract")
    push("# metadata + the required viewmodel clips from the depot, decode raw WAVs, rebuild wav/ manifest/.")
    push("python.exe tools/cs2/extract-weapon-audio.py --download --refresh-index")
    push("")
    push("# Subsequent run against the caches (no downloads needed once chunks/clips/raw WAVs exist):")
    push("python.exe tools/cs2/extract-weapon-audio.py")
    push("")
    push("# Validate the staged outputs without touching depot or packs:")
    push("python.exe tools/cs2/extract-weapon-audio.py --verify-only")
    push("```")
    push("")
    push("Exact DepotDownloader command the tool runs when a chunk is missing (manifest pinned to the shared dir VPK's manifest):")
    push("")
    push("```powershell")
    push("& 'build/counter-strike-export/depot-downloader/DepotDownloader.exe' -app 730 -depot 2347770 `")
    push("  -manifest 5999080774450858427 -filelist 'build/cs2-audio-extra/evidence/audio-chunks.txt' `")
    push("  -dir 'build/cs2-audio-extra/depot'")
    push("```")
    push("")
    push("## Exact commands for the later install task (not run by this stage)")
    push("")
    push("Preconditions: run from the repo root. The staged clips are `build/cs2-audio-extra/wav/*.wav`; "
         "`build/cs2-audio-extra/armoryAudio.json` holds the 45 armoryAudio entries (slots 46-90).")
    push("")
    push("```powershell")
    push("# 0. Validate the staged audio and re-hash every clip.")
    push("python.exe tools/cs2/extract-weapon-audio.py --verify-only")
    push("")
    push("# 1. Copy every staged WAV into each CS2 pack's source-audio/ folder.")
    push("$wav = Resolve-Path 'build/cs2-audio-extra/wav'")
    push("$maps = Join-Path $env:USERPROFILE 'Documents\\cs-sim\\maps'")
    push("Get-ChildItem -LiteralPath $maps -Directory -Filter 'de_*' | ForEach-Object {")
    push("  Copy-Item -Path (Join-Path $wav '*.wav') -Destination (Join-Path $_.FullName 'source-audio') -Force")
    push("}")
    push("")
    push("# 2. Dry-run the armoryAudio merge into every de_* map-manifest.json, then apply it.")
    push("python.exe build/cs2-audio-extra/merge-armory-audio.py --armory build/cs2-audio-extra/armoryAudio.json --dry-run")
    push("python.exe build/cs2-audio-extra/merge-armory-audio.py --armory build/cs2-audio-extra/armoryAudio.json")
    push("")
    push("# 3. Re-run the existing armory hash audit (GLBs are untouched; this proves nothing else moved).")
    push("python.exe build/armory_audit.py")
    push("```")
    push("")
    push("Install notes:")
    push("- `merge-armory-audio.py` replaces/inserts armoryAudio entries by slot, so slots 0-45 written previously stay byte-identical. "
         "Each pack's resulting array is 17 existing + 45 new = 62 entries, exactly the loader cap `mapArmorySlots.size`; "
         "`readMapArmoryAudio` rejects arrays longer than 62.")
    push("- Current packs already contain an earlier install of slots 46-90: steps 1 and 2 are still required so the 6 re-mixed knife "
         "equip WAVs (slots 81, 86-90) replace the older draw2-based files and every pinned sha256 in the manifest is updated. "
         "`merge-armory-audio.py --dry-run` reports `62 -> 62 entries (+0 added, 45 replaced, 17 old kept, 326 wavs verified)` "
         "against the current packs; on a fresh pack without slots 46-90 it reports `17 -> 62 entries (+45 added, 0 replaced, ...)`.")
    push("- Never rename a staged WAV without regenerating `armoryAudio.json`; every entry pins the file's sha256.")
    push("- `_test/loader-check.mjs` and `_test/merge-check.py` live under `build/cs2-audio-extra/_test/` (gitignored); they write "
         "only under `_test/` and never touch a real map pack.")
    push("")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output root (default build/cs2-audio-extra)")
    parser.add_argument("--depot", type=Path, default=DEFAULT_DEPOT, help="existing CS2 depot root holding game/csgo VPKs")
    parser.add_argument("--s2v", type=Path, default=DEFAULT_S2V, help="Source2Viewer-CLI.exe")
    parser.add_argument("--downloader", type=Path, default=DEFAULT_DOWNLOADER, help="DepotDownloader.exe")
    parser.add_argument("--events", type=Path, default=None, help="game_sounds_weapons.vsndevts (decompiled)")
    parser.add_argument("--vdata", type=Path, default=None, help="scripts/weapons.vdata (decompiled)")
    parser.add_argument("--clips", type=Path, default=None,
                        help="viewmodel clip text root holding rifle/, pistol/, knife/ "
                             "(default <out>/raw/clips/animation/anims/viewmodel; extracted when missing)")
    parser.add_argument("--download", action="store_true", help="download missing pak01 archives with DepotDownloader into <out>/depot")
    parser.add_argument("--manifest", default=DEFAULT_MANIFEST,
                        help="depot manifest id pinned for DepotDownloader (default matches the shared dir VPK; '' = live manifest)")
    parser.add_argument("--refresh-index", action="store_true", help="re-list sounds/weapons/ and viewmodel clips from pak01_dir.vpk with Source 2 Viewer")
    parser.add_argument("--force", action="store_true", help="re-decode raw WAVs even if cached copies exist")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg executable used to decode MP3-compressed depot sounds to PCM16 WAV")
    parser.add_argument("--threads", type=int, default=8, help="Source 2 Viewer thread count (default 8)")
    parser.add_argument("--verify-only", action="store_true", help="validate an existing manifest/ wav/ output tree and exit")
    args = parser.parse_args()

    out = args.out if args.out.is_absolute() else (ROOT / args.out)
    out = out.resolve()
    args.depot = (args.depot if args.depot.is_absolute() else ROOT / args.depot).resolve()
    args.s2v = (args.s2v if args.s2v.is_absolute() else ROOT / args.s2v).resolve()
    args.downloader = (args.downloader if args.downloader.is_absolute() else ROOT / args.downloader).resolve()
    args.events = (args.events if args.events is not None else out / "evidence" / "soundevents" / "game_sounds_weapons.vsndevts")
    args.events = args.events if args.events.is_absolute() else (ROOT / args.events)
    args.events = args.events.resolve()
    clips_explicit = args.clips is not None
    args.vdata = (args.vdata if args.vdata is not None else out / "evidence" / "scripts" / "scripts" / "weapons.vdata")
    args.vdata = args.vdata if args.vdata.is_absolute() else (ROOT / args.vdata)
    args.vdata = args.vdata.resolve()
    args.clips = (args.clips if args.clips is not None else out / "raw" / "clips" / "animation" / "anims" / "viewmodel")
    args.clips = args.clips if args.clips.is_absolute() else (ROOT / args.clips)
    args.clips = args.clips.resolve()

    if args.verify_only:
        return verify_only(out)

    started = time.time()
    shared_depot = args.depot
    dir_vpk = find_game_file(out, shared_depot, "pak01_dir.vpk")
    if not dir_vpk:
        print(f"FAIL: pak01_dir.vpk not found under {rel(out / 'depot')} or {rel(shared_depot)}", file=sys.stderr)
        return 2
    for directory in ("evidence", "work", "raw/wav", "wav"):
        (out / directory).mkdir(parents=True, exist_ok=True)

    try:
        index = load_or_refresh_index(out, dir_vpk, args.s2v, args.refresh_index)
        print(f"VPK index: {len(index)} sounds/weapons entries", flush=True)
        ensure_metadata(out, args, dir_vpk, shared_depot)
        clip_summary = {"extracted": 0, "cached": 0, "missing": []}
        if not clips_explicit:
            clip_summary = ensure_clips(out, args, dir_vpk, shared_depot)
            if clip_summary["extracted"]:
                print(f"Viewmodel clips: extracted {clip_summary['extracted']} missing clip(s)", flush=True)
        if not args.clips.is_dir():
            raise ToolError(
                f"Viewmodel clip root missing: {args.clips}\n"
                "Omit --clips to let the tool extract the required clips from the depot."
            )
        events = parse_soundevents(args.events)
        vdata = parse_vdata(args.vdata)
        print(f"Metadata: {len(events)} sound events, {len(vdata)} weapon scripts, clips at {rel(args.clips)}", flush=True)
        plan = build_plan(events, vdata, args.clips)
        vsnd_paths = sorted({
            (clip["vsnd"] if clip["kind"] == "sample" else layer["vsnd"])
            for _, _, clip in iter_slots_actions(plan)
            for layer in ([clip] if clip["kind"] == "sample" else clip["layers"])
        })
        total_clips = sum(len(clips) for slot in plan for clips in slot["actions"].values())
        print(f"Plan: {len(plan)} slots, {total_clips} clips from {len(vsnd_paths)} unique vsnd source(s)", flush=True)
        raw_summary = extract_raw_wavs(out, args, shared_depot, dir_vpk, index, vsnd_paths)
        # The VPK stage is only hardlinks; remove it so no multi-GB apparent folder is left behind.
        shutil.rmtree(out / "work" / "vpk-stage", ignore_errors=True)
        ffmpeg_path = resolve_ffmpeg(args)
        if ffmpeg_path:
            try:
                version = subprocess.run([ffmpeg_path, "-version"], capture_output=True, text=True, timeout=30)
                raw_summary["ffmpeg"] = {"path": rel(Path(ffmpeg_path)) if Path(ffmpeg_path).exists() else ffmpeg_path,
                                         "version": (version.stdout or "").splitlines()[0] if version.stdout else ""}
            except OSError:
                pass
        print(f"Raw WAVs: {raw_summary['extracted']} decoded, {raw_summary['cached']} cached, "
              f"transports={raw_summary['transports']}", flush=True)
        records = build_outputs(out, plan, index, args)
        manifest = build_manifest(out, plan, records, index, raw_summary, clip_summary, args, time.time() - started)
        armory = manifest["armoryAudio"]
        validation = validate_outputs(out, manifest)
        manifest["validation"] = {
            "ok": validation["ok"], "errors": validation["errors"], "warnings": validation["warnings"],
            "wavFiles": validation["wavFiles"], "bytes": validation["bytes"],
        }
        if not validation["ok"]:
            raise ToolError("Validation failed:\n" + "\n".join(validation["errors"][:30]))
        (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        (out / "armoryAudio.json").write_text(json.dumps(armory, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        chunk_files = []
        depot_dir = out / "depot" / "game" / "csgo"
        if depot_dir.is_dir():
            for path in sorted(depot_dir.glob("pak01_*.vpk")):
                chunk_files.append({"file": rel(path), "bytes": path.stat().st_size})
        report = render_report(out, manifest, validation, chunk_files)
        (out / "report.md").write_text(report, encoding="utf-8")
        # Re-read the written manifest through the same verifier used by --verify-only.
        written = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
        recheck = validate_outputs(out, written)
        if not recheck["ok"]:
            raise ToolError("Post-write verification failed: " + "; ".join(recheck["errors"][:10]))
        totals = written["totals"]
        print(f"OK: {totals['slots']} slots, {totals['wavFiles']} WAV files, {totals['totalBytes']:,} bytes "
              f"({format_bytes(totals['totalBytes'])}) in {time.time() - started:.1f}s", flush=True)
        print(f"  manifest: {rel(out / 'manifest.json')}")
        print(f"  armoryAudio: {rel(out / 'armoryAudio.json')} ({len(armory)} entries)")
        print(f"  report: {rel(out / 'report.md')}")
        print(f"  staged wavs: {rel(out / 'wav')}/")
        return 0
    except ToolError as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
