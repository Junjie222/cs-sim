#!/usr/bin/env python
"""Write the CS2 third-person animation clips onto the team rigs (source-teams/ct.glb and t.glb).

usage: python -I tools/cs2/build-team-animations.py [--team ct t] [--source-dir DIR] [--out-dir DIR]
                                                    [--dmx-root DIR] [--addon DIR] [--contract FILE]

Reads the un-animated rig ({team}.before-animations.glb, else {team}.glb when that still only has idle/run/crouch),
appends the clips below to a COPY and writes {out-dir}/{team}.glb plus {out-dir}/clip-contract.json (name, duration,
loop, frames, source ... for every clip). Nothing in the installed packs is touched; installing the files (hard links,
manifest sha256) is a separate step. The output is deterministic: the same inputs give the same bytes.

Defaults (R = this repository, packs = the app's map packs, tools/library_path.py):
  --source-dir  packs/de_mirage/source-teams                      (the 9 CS2 packs hold hard links to the same two files)
  --out-dir     R/build/counter-strike-export/team-animations
  --dmx-root    R/build/counter-strike-export/team-anim-dmx        (a Source2Viewer export root, see below)
  --addon       R/build/counter-strike-export/addon                (the SourceIO addon: datamodel_v2 reads the DMX)
  --contract    {out-dir}/clip-contract.json

DMX sources are the CS2 worldmodel clips (rifle stance + shared deaths) decompiled with Source2Viewer-CLI from the local
game files:
  Source2Viewer-CLI.exe -i <csgo>/pak01_dir.vpk -f animation/anims/world/rifle/_default_rifle/ -d -o <dmx-root> -q
  Source2Viewer-CLI.exe -i <csgo>/pak01_dir.vpk -f animation/anims/world/shared/death_ -d -o <dmx-root> -q
The DMX files land in <dmx-root>/phase2/animation/anims/world/... ; any directory layout works, files are found by name.
The third-person deploys (draw_<weapon>, draw_crouch_<weapon>) come from --draw-root, exported per weapon folder WITH the .vnmclip
documents (their m_sourceFilename names the DMX, which several weapons share):
  Source2Viewer-CLI.exe -i <csgo>/pak01_dir.vpk -f animation/anims/world/rifle/rifle_ak/draw -d -o <draw-root> -q   (each folder)
They are stored as upper-body layers: pelvis / leg / ankle / ball tracks are dropped, and so are constant position tracks equal
to the rig's own bone offset. src/actor-draw.mjs layers them over the locomotion pose (the install: install-team-animations.py
--previous <folder of the rigs installed now>).

Clip names = the vnmclip stem with `_rifle` removed (run_n, walk_se, crouch_w, jump_n, ladder_facing_fast_neg45, death_chest_a ...).
Retarget convention (identical to the idle/run/crouch clips already on the rigs, reproduced to float32 precision):
  * one glTF animation per clip, one translation + one rotation channel per animated bone (63 bones = 126 channels)
  * DMX bone name == glTF node name, except `wpn` -> `ThirdPersonWeaponSocket`; `root_motion` is never keyed (it is zero in
    every locomotion and death clip, the pelvis carries all the motion); bones the rig lacks are skipped
  * positions: DMX inches * 0.0254 -> metres; NO axis swap (the rig's node basis is the DMX bone basis, the yaw-180 sits on the
    `CS2_CT` wrapper node); rotations: DMX quaternion (x, y, z, w), normalised, hemisphere-continuous within a track, NO axis swap
  * samples with t < 0 are dropped, LINEAR interpolation, times in seconds (30 fps source), constant tracks stored as 2 keys
  * `clip.duration` is the last key time; looping clips have last key == first key (checked: < 1 deg, < 1 cm), so the
    duration IS the loop period. The DMX data of a few tracks misses that by more (walk_s ankle_R 1.5 deg, ladder_facing_crouch_45
    ankle_L 7 deg); such a track is repaired by fading the error out over its last 8 frames (reported in the contract)
The grip bones: CS2's skeleton has `wpnHand_R` and `wpnHand_L` under `wpn`: where the hands sit on the gun. In every CS2 clip the right
hand is exactly on `wpnHand_R`, whatever the pelvis does, because the game snaps the gun to it last. The rigs get both as plain nodes
and every clip carries their tracks, so src/actor-hold.mjs can do that snap (wpn = hand_R * inverse(wpnHand_R)).
Weapon holds (hold_<weapon>, hold_crouch_<weapon>, from --hold-root, exported per weapon folder like the deploys, filter `idle_`): CS2's
idle_<weapon> clips are additive poses over the stance's idle. The export's `+non_additive` DMX is that sum, so the delta stored here
is inverse(stance idle) * sum, in each bone's own frame (rotation) and as a difference (position); a bone with no delta has no track.
Deploys also keep the pelvis ROTATION as a reference (never written to the pelvis): the game layers them in model space, so the
upper body points where the clip says although the legs turn the pelvis under it.
Size: one `times` accessor per distinct time array per clip, one bufferView per clip, and aliases (inair_* == jump_*, the
legacy death names) reuse the same accessors, so only the sampler/channel JSON is repeated.
Every added animation carries extras {"cs2": {source, fps, frames, duration, loop, group[, aliasOf]}} which GLTFLoader exposes
as AnimationClip.userData.cs2.
"""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
DEFAULT_MAPS = maps_folder()
DIRS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
AIR = ["stand", "n", "e", "s", "w"]
LADDER_ANGLES = ["neg135", "neg90", "neg45", "", "45", "90", "135"]
EXISTING = ("idle", "run", "crouch")          # already on the rigs, never rewritten
BONE_ALIAS = {"wpn": "ThirdPersonWeaponSocket"}
SKIP_BONES = {"root_motion"}
INCH = 0.0254
SEAM_DEG, SEAM_CM = 1.0, 1.0                # a looping track whose last key differs from its first by more is repaired
SEAM_WINDOW = 8                              # frames (0.27 s) over which a seam error is faded out

# (clip name, DMX file stem, group, loop). `loop` clips must have a clean seam (checked below).
CLIPS = []
for _d in DIRS:
    CLIPS.append((f"run_{_d}", f"run_{_d}_rifle", "run", True))
for _d in DIRS:
    CLIPS.append((f"walk_{_d}", f"walk_{_d}_rifle", "walk", True))
for _d in DIRS:
    CLIPS.append((f"crouch_{_d}", f"crouch_{_d}_rifle", "crouch_walk", True))
for _a in AIR:
    CLIPS.append((f"jump_{_a}", f"jump_{_a}_rifle", "jump", False))
for _a in AIR:
    CLIPS.append((f"jump_crouch_{_a}", f"jump_crouch_{_a}_rifle", "jump_crouch", False))
for _a in AIR:                                   # the same DMX again, stored once (shared accessors)
    CLIPS.append((f"inair_{_a}", f"jump_{_a}_rifle", "inair", False))
for _a in AIR:
    CLIPS.append((f"inair_crouch_{_a}", f"jump_crouch_{_a}_rifle", "inair_crouch", False))
for _side in ("facing", "back"):
    for _kind in ("fast", "crouch"):
        for _s in LADDER_ANGLES:
            _sfx = f"_{_s}" if _s else ""
            CLIPS.append((f"ladder_{_side}_{_kind}{_sfx}", f"{_side}_{_kind}{_sfx}_rifle", f"ladder_{_kind}", True))
for _n in ("chest_a", "chest_b", "gut_a", "gut_b", "rknee_a", "rknee_b", "rshoulder", "lowviolence"):
    CLIPS.append((f"death_{_n}", f"death_{_n}", "death", False))
for _n in ("body", "head", "crouch_body", "crouch_head"):
    CLIPS.append((f"death_poses_{_n}", f"death_poses_{_n}", "death_poses", False))
# Legacy names read by the old view code (src/view.mjs useLocalActor): cheap aliases of the real clips above.
LEGACY = [("death", "death_chest_b"), ("deathHead", "death_chest_a"), ("deathHeadAlt", "death_rshoulder"), ("deathLeg", "death_rknee_a")]
for _name, _target in LEGACY:
    CLIPS.append((_name, f"{_target}", "legacy_death", False))
# The knife stance (CS2 animation/anims/world/knife/_default_knife): the same clip set as the rifle stance, named knife_<clip>.
# The view switches an actor to it while the actor holds a knife (src/actor-anim.mjs rig.stance). Taken from --knife-root.
KNIFE_CLIPS = [("knife_idle", "idle_knife", "knife_existing", True), ("knife_crouch", "idle_crouch_knife", "knife_existing", True)]
for _name, _stem, _group, _loop in [c for c in CLIPS if not c[0].startswith("death") and c[2] != "legacy_death"]:
    KNIFE_CLIPS.append((f"knife_{_name}", _stem[:-len("_rifle")] + "_knife", f"knife_{_group}", _loop))
# Third-person deploy clips (draw_<weapon>, draw_crouch_<weapon>): found by their .vnmclip documents under --draw-root, whose
# m_sourceFilename names the DMX (several weapons share one, e.g. draw_m4a1s -> _default_rifle/draw_rifle.dmx: stored once).
# They are upper-body layers: the pelvis and leg tracks are dropped, so the legs keep the locomotion pose under them.
DRAW_GROUP = "draw"
# The pistol stance (_default_pistol, --pistol-root): pistols and the C4 move in it (worldmodel.vnmgraph `locomotion_pistol`), and
# grenades in the knife stance (`locomotion_knife`).
PISTOL_CLIPS = [(name.replace("knife_", "pistol_", 1), stem[:-len("_knife")] + "_pistol", group.replace("knife_", "pistol_", 1), loop)
                for name, stem, group, loop in KNIFE_CLIPS]
HOLD_GROUP = "hold"
HOLD_STANCES = {"pistol": "pistol", "knife": "knife", "grenade": "knife", "rifle": "rifle"}     # world/<class>/ folder -> its stance
# Grip bones added under the weapon socket (rest: the rifle idle).
GRIP_BONES = ("wpnHand_R", "wpnHand_L")
LOWER_BODY = ("pelvis", "leg_", "ankle_", "ball_", "attachFoot_")


class DrawList(list):
    root = None


def parse_args():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--team", nargs="+", default=["ct", "t"], choices=["ct", "t"])
    ap.add_argument("--source-dir", type=Path, default=DEFAULT_MAPS / "de_mirage" / "source-teams")
    ap.add_argument("--out-dir", type=Path, default=REPO / "build" / "counter-strike-export" / "team-animations")
    ap.add_argument("--dmx-root", type=Path, default=REPO / "build" / "counter-strike-export" / "team-anim-dmx")
    ap.add_argument("--addon", type=Path, default=REPO / "build" / "counter-strike-export" / "addon")
    ap.add_argument("--contract", type=Path, default=None)
    ap.add_argument("--knife-root", type=Path, default=REPO / "build" / "counter-strike-export" / "knife-stance-dmx",
                    help="Source2Viewer export of animation/anims/world/knife/_default_knife/ (phase2 DMX); '' skips the knife stance")
    ap.add_argument("--pistol-root", type=Path, default=REPO / "build" / "counter-strike-export" / "pistol-stance-dmx",
                    help="Source2Viewer export of animation/anims/world/pistol/_default_pistol/; '' skips the pistol stance")
    ap.add_argument("--idle-root", type=Path, default=REPO / "build" / "counter-strike-export" / "team-anim-dmx-idle",
                    help="Source2Viewer export of animation/anims/world/rifle/_default_rifle/idle_ (grip bones of idle and crouch)")
    ap.add_argument("--hold-root", type=Path, default=REPO / "build" / "counter-strike-export" / "hold-anim-dmx",
                    help="Source2Viewer export of animation/anims/world/*/*/idle_ (vnmclip + DMX); '' skips the weapon holds")
    ap.add_argument("--draw-root", type=Path, default=REPO / "build" / "counter-strike-export" / "draw-anim-dmx",
                    help="Source2Viewer export of animation/anims/world/*/*/draw* (vnmclip + phase2 DMX); '' skips the draw clips")
    return ap.parse_args()


def read_glb(path):
    raw = Path(path).read_bytes()
    magic, version, total = struct.unpack_from("<4sII", raw, 0)
    assert magic == b"glTF" and version == 2 and total == len(raw), "not a GLB 2.0 file"
    jl, jt = struct.unpack_from("<I4s", raw, 12)
    assert jt == b"JSON"
    doc = json.loads(raw[20:20 + jl])
    off = 20 + jl
    bl, bt = struct.unpack_from("<I4s", raw, off)
    assert bt == b"BIN\0"
    return doc, bytearray(raw[off + 8:off + 8 + bl])


def write_glb(path, doc, binary):
    binary.extend(b"\0" * (-len(binary) % 4))
    doc["buffers"][0]["byteLength"] = len(binary)
    meta = json.dumps(doc, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(meta) + len(binary), len(meta), b"JSON"))
        f.write(meta)
        f.write(struct.pack("<I4s", len(binary), b"BIN\0"))
        f.write(binary)


def index_dmx(root):
    found = {}
    for path in sorted(Path(root).rglob("*.dmx")):
        found.setdefault(path.stem, []).append(path)
    return found


def pick(index, root, stem):
    rows = index.get(stem, [])
    # prefer the rifle stance / shared deaths when a stem exists under several weapons
    rows = [p for p in rows if "_default_rifle" in p.as_posix() or "/shared/" in p.as_posix()] or rows
    if len(rows) != 1:
        raise SystemExit(f"DMX '{stem}.dmx' under {root}: {'not found' if not rows else 'ambiguous ' + str(rows)}")
    return rows[0]


def read_dmx(datamodel_v2, path):
    """-> (fps, {bone: {"position"|"orientation": (times seconds >= 0, values)}}); inches / raw quaternions."""
    data = datamodel_v2.load(Path(path))
    clip = data.root["animationList"]["animations"][0]
    out = {}
    for ch in clip["channels"]:
        if ch["toAttribute"] not in ("position", "orientation"):
            continue                                                     # scalar channels (weapon/morph controls)
        layer = ch["log"]["layers"][0]
        t = np.array([float(x) for x in layer["times"]], dtype=np.float64)
        v = np.array([[float(c) for c in row] for row in layer["values"]], dtype=np.float64)
        keep = t >= 0
        out.setdefault(ch["toElement"].name, {})[ch["toAttribute"]] = (t[keep], v[keep])
    return float(clip["frameRate"]), out


def is_constant(v, kind):
    if len(v) < 2:
        return True
    if kind == "position":
        return np.abs(v - v[0]).max() < 1e-6
    return np.abs(np.abs(np.sum(v * v[0], axis=1)) - 1).max() < 1e-9


def qmul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def qscale(q, w):
    """q**w for a unit quaternion (x, y, z, w) on the shortest arc."""
    if q[3] < 0:
        q = -q
    s = np.linalg.norm(q[:3])
    if s < 1e-12:
        return np.array([0.0, 0.0, 0.0, 1.0])
    half = np.arctan2(s, q[3]) * w
    return np.append(q[:3] / s * np.sin(half), np.cos(half))


def repair_seam(v, kind):
    """Makes the last key of a looping track equal to its first by fading the error out over the last SEAM_WINDOW frames."""
    n = len(v)
    k = min(SEAM_WINDOW, n - 1)
    out = v.copy()
    if kind == "position":
        err = v[0] - v[-1]
        for i in range(n - 1 - k, n):
            out[i] = v[i] + err * ((i - (n - 1 - k)) / k)
        return out
    first = v[0] if float(v[0] @ v[-1]) >= 0 else -v[0]
    conj = np.array([-v[-1][0], -v[-1][1], -v[-1][2], v[-1][3]])
    delta = qmul(first, conj)                                    # delta * last == first
    for i in range(n - 1 - k, n):
        q = qmul(qscale(delta, (i - (n - 1 - k)) / k), v[i])
        out[i] = q / np.linalg.norm(q)
    return out


def draw_clips(root):
    """-> [(clip name, dmx path)] for every draw_*.vnmclip (draw2_* alternates are skipped) under `root`."""
    import re
    out = []
    for doc in sorted(Path(root).rglob("draw_*.vnmclip")):
        m = re.search(r'm_sourceFilename\s*=\s*"([^"]+)"', doc.read_text(encoding="utf-8", errors="replace"))
        if not m:
            raise SystemExit(f"{doc}: no m_sourceFilename")
        dmx = Path(root) / m.group(1)
        if not dmx.exists():
            raise SystemExit(f"{doc}: source {dmx} was not exported")
        out.append((doc.stem, dmx))
    names = [name for name, _ in out]
    if len(set(names)) != len(names):
        raise SystemExit(f"duplicate draw clip names under {root}")
    return out


def hold_clips(root):
    """-> [(clip name, summed-pose dmx, stance, crouched)] for every additive idle_<weapon>.vnmclip under `root`."""
    out = []
    for dmx in sorted(Path(root).glob("animation/anims/world/*/*/idle_*.vnmclip+non_additive.dmx")):
        stem = dmx.name.split(".", 1)[0]
        stance = HOLD_STANCES.get(dmx.parent.parent.name)
        if stance is None and stem.endswith("_c4"):
            stance = "pistol"
        if stance is None:
            continue
        crouched = stem.startswith("idle_crouch_")
        weapon = stem[len("idle_crouch_" if crouched else "idle_"):]
        out.append((f"hold_crouch_{weapon}" if crouched else f"hold_{weapon}", dmx, stance, crouched))
    names = [row[0] for row in out]
    if len(set(names)) != len(names):
        raise SystemExit(f"duplicate hold clip names under {root}")
    return out


def add_grip_bones(doc, idle):
    """Adds the grip bones under the weapon socket (the pose of the rifle idle) and their tracks to the existing static clips."""
    nodes = doc["nodes"]
    socket = next(i for i, n in enumerate(nodes) if n.get("name") == BONE_ALIAS["wpn"])
    for name in GRIP_BONES:
        if any(n.get("name") == name for n in nodes):
            raise SystemExit(f"the rig already has {name}")
        t, r = (idle[name][k][1][0] for k in ("position", "orientation"))
        nodes.append(dict(name=name, translation=[float(v) for v in t * INCH], rotation=[float(v) for v in r / np.linalg.norm(r)]))
        nodes[socket].setdefault("children", []).append(len(nodes) - 1)


def add_static_tracks(doc, binary, animation, tracks, duration):
    """Adds constant tracks [(node, 'translation'|'rotation', value)] to an animation."""
    accessors, views = doc["accessors"], doc["bufferViews"]
    base, blob = len(binary), np.array([0.0, duration], dtype="<f4").tobytes()
    offsets = []
    for _, _, value in tracks:
        offsets.append(len(blob))
        blob += np.array([value, value], dtype="<f4").tobytes()
    binary.extend(blob)
    binary.extend(b"\0" * (-len(binary) % 4))
    views.append(dict(buffer=0, byteOffset=base, byteLength=len(blob)))
    accessors.append(dict(bufferView=len(views) - 1, byteOffset=0, componentType=5126, count=2, type="SCALAR", min=[0.0],
                          max=[float(np.float32(duration))]))
    times = len(accessors) - 1
    for (node, path, _), offset in zip(tracks, offsets):
        accessors.append(dict(bufferView=len(views) - 1, byteOffset=offset, componentType=5126, count=2,
                              type="VEC3" if path == "translation" else "VEC4"))
        animation["channels"].append(dict(sampler=len(animation["samplers"]), target=dict(node=node, path=path)))
        animation["samplers"].append(dict(input=times, output=len(accessors) - 1, interpolation="LINEAR"))


def hold_tracks(total, base, by_name):
    """The additive tracks of a weapon hold: what must be added to the stance's idle `base` to get the pose `total`."""
    tracks = []
    for bone, props in total.items():
        node = BONE_ALIAS.get(bone, bone)
        if bone in SKIP_BONES or bone.startswith(LOWER_BODY) or bone in ("wpn", "wpnPivot") or node not in by_name or bone not in base:
            continue                                                     # the snap places wpn, so its own delta has no use
        move = (props["position"][1][0] - base[bone]["position"][1][0]) * INCH
        if np.abs(move).max() > 1e-4:
            tracks.append((by_name[node], "translation", move))
        a, b = (v / np.linalg.norm(v) for v in (base[bone]["orientation"][1][0], props["orientation"][1][0]))
        turn = qmul(np.array([-a[0], -a[1], -a[2], a[3]]), b)
        turn = turn if turn[3] >= 0 else -turn
        if np.linalg.norm(turn[:3]) > 1e-3:                              # 0.1 degree
            tracks.append((by_name[node], "rotation", turn))
    return tracks


def matrix(bone):
    """4x4 of a DMX bone's first key, in metres."""
    x, y, z, w = bone["orientation"][1][0] / np.linalg.norm(bone["orientation"][1][0])
    m = np.eye(4)
    m[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                 [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
    m[:3, 3] = bone["position"][1][0] * INCH
    return m


def hold_pieces(total):
    """A weapon in two pieces (Dual Berettas, Shadow Daggers): the clip poses the weapon's own bones as well. -> column-major 4x4 of the
    right piece (weapon_r) in the `weapon` bone and of the left piece (weapon_l) in the left hand, or None."""
    if any(name not in total for name in ("weapon", "weapon_hand_l", "weapon_hand_r", "weapon_l", "weapon_r")):
        return None
    weapon = matrix(total["weapon"])
    if np.abs(weapon - np.eye(4)).max() > 1e-3:
        raise SystemExit("a two-piece weapon whose weapon bone is not on the socket")
    left = np.linalg.inv(matrix(total["wpnHand_L"])) @ matrix(total["weapon_hand_l"]) @ matrix(total["weapon_l"])
    right = matrix(total["weapon_hand_r"]) @ matrix(total["weapon_r"])
    return {"right": [round(float(v), 6) for v in right.T.ravel()], "left": [round(float(v), 6) for v in left.T.ravel()]}


def append_clip(doc, binary, by_name, dmx_path, datamodel_v2, loop, upper_body=False):
    """Writes one DMX clip's keyframes into `binary`; -> dict(rows=[(node, path, time acc, value acc)], frames, duration, seam)."""
    accessors, views = doc["accessors"], doc["bufferViews"]
    fps, bones = read_dmx(datamodel_v2, dmx_path)
    t0 = min(t[0] for b in bones.values() for t, _ in b.values())
    frames = max(len(b["orientation"][0]) for b in bones.values() if "orientation" in b)
    duration = max(b["orientation"][0][-1] for b in bones.values() if "orientation" in b) - t0
    chunks, offset, times_cache, channels, repaired = [], 0, {}, [], []

    def put(arr):
        nonlocal offset
        arr = np.ascontiguousarray(arr, dtype="<f4")
        pos = offset
        chunks.append(arr.tobytes())
        offset += arr.nbytes
        return pos, arr

    for dmx_bone, props in bones.items():
        node_name = BONE_ALIAS.get(dmx_bone, dmx_bone)
        if dmx_bone in SKIP_BONES or node_name not in by_name:
            continue
        if upper_body and dmx_bone.startswith(LOWER_BODY) and dmx_bone != "pelvis":
            continue
        for prop, gl in (("position", "translation"), ("orientation", "rotation")):
            if prop not in props or (upper_body and dmx_bone == "pelvis" and prop == "position"):
                continue
            t, v = props[prop]
            t = t - t0
            if prop == "position":
                v = v * INCH
            else:
                v = v / np.linalg.norm(v, axis=1, keepdims=True)
                for i in range(1, len(v)):                      # hemisphere continuity
                    if np.dot(v[i - 1], v[i]) < 0:
                        v[i] = -v[i]
            if loop and len(v) > 2 and not is_constant(v, prop):
                if prop == "position":
                    bad = np.abs(v[-1] - v[0]).max() * 100 >= SEAM_CM
                else:
                    bad = np.degrees(2 * np.arccos(min(1.0, abs(float(v[0] @ v[-1]))))) >= SEAM_DEG
                if bad:
                    repaired.append(f"{dmx_bone}.{gl}")
                    v = repair_seam(v, prop)
            if upper_body and prop == "position" and is_constant(v, prop):
                rest = doc["nodes"][by_name[node_name]].get("translation")
                if rest is not None and np.abs(v[0] - np.array(rest)).max() < 1e-4:
                    continue                                     # a deploy's bone length equals the rig's: nothing to layer
            if is_constant(v, prop):
                t = np.array([0.0, max(duration, 1 / 30)])
                v = np.vstack([v[0], v[0]])
            elif len(t) == 1:
                t = np.array([0.0, 1 / 30])
                v = np.vstack([v[0], v[0]])
            assert np.all(np.diff(t.astype(np.float32)) > 0), (dmx_path, dmx_bone, prop)
            tkey = t.astype("<f4").tobytes()
            if tkey not in times_cache:
                pos, arr = put(t)
                times_cache[tkey] = (pos, len(t), float(arr[0]), float(arr[-1]))
            channels.append((by_name[node_name], gl, tkey, v))
    placed = []
    for node, gl, tkey, v in channels:
        pos, _ = put(v)
        placed.append((node, gl, tkey, pos, len(v), "VEC3" if gl == "translation" else "VEC4"))
    blob = b"".join(chunks)
    base = len(binary)
    binary.extend(blob)
    binary.extend(b"\0" * (-len(binary) % 4))
    views.append(dict(buffer=0, byteOffset=base, byteLength=len(blob)))
    view = len(views) - 1
    tacc = {}
    for tkey, (pos, count, lo, hi) in times_cache.items():
        accessors.append(dict(bufferView=view, byteOffset=pos, componentType=5126, count=count, type="SCALAR", min=[lo], max=[hi]))
        tacc[tkey] = len(accessors) - 1
    rows = []
    for node, gl, tkey, pos, count, typ in placed:
        accessors.append(dict(bufferView=view, byteOffset=pos, componentType=5126, count=count, type=typ))
        rows.append((node, gl, tacc[tkey], len(accessors) - 1))
    rot_seam = [float(np.degrees(2 * np.arccos(min(1.0, abs(float(v[0] @ v[-1])))))) for (_, gl, _, v) in channels if gl == "rotation" and len(v) > 2]
    pos_seam = [float(np.abs(v[-1] - v[0]).max() * 100) for (_, gl, _, v) in channels if gl == "translation" and len(v) > 2]
    return dict(rows=rows, frames=int(frames), duration=float(duration), fps=fps,
                seam_deg=max(rot_seam or [0.0]), seam_cm=max(pos_seam or [0.0]), repaired=repaired)


def build_team(team, source, dmx_root, index, out_path, datamodel_v2, draws=(), knife=None, pistol=None, holds=(), idles=None):
    doc, binary = read_glb(source)
    names = [a.get("name") for a in doc.get("animations", [])]
    if names != list(EXISTING):
        raise SystemExit(f"{source} already has clips {names}; build from the un-animated rig ({team}.before-animations.glb)")
    nodes = doc["nodes"]
    if idles:
        add_grip_bones(doc, idles["rifle"][0])
    by_name = {n["name"]: i for i, n in enumerate(nodes) if n.get("name")}
    if idles:
        for name, pose in zip(("idle", "crouch"), idles["rifle"]):
            anim = doc["animations"][names.index(name)]
            end = max(doc["accessors"][s["input"]]["max"][0] for s in anim["samplers"])
            add_static_tracks(doc, binary, anim, [(by_name[bone], gl, pose[bone][key][1][0] * (INCH if key == "position" else 1))
                                                  for bone in GRIP_BONES for key, gl in (("position", "translation"), ("orientation", "rotation"))], end)
    cache, contract = {}, []
    for name in EXISTING:                                                # the body tracks of the three existing clips stay byte-for-byte
        anim = doc["animations"][names.index(name)]
        end = max(doc["accessors"][s["input"]]["max"][0] for s in anim["samplers"])
        keys = max(doc["accessors"][s["input"]]["count"] for s in anim["samplers"])      # idle/crouch: 2-key static poses
        contract.append(dict(name=name, duration=round(end, 4), loop=True, frames=keys, group="existing", source="existing", aliasOf=None,
                             seamDeg=None, seamCm=None, seamRepairedTracks=[]))
    jobs = [(name, pick(index, dmx_root, stem), group, loop, dmx_root) for name, stem, group, loop in CLIPS]
    jobs += [(name, path, DRAW_GROUP, False, draws.root) for name, path in draws]
    if knife:
        jobs += [(name, pick(knife["index"], knife["root"], stem), group, loop, knife["root"]) for name, stem, group, loop in KNIFE_CLIPS]
    if pistol:
        jobs += [(name, pick(pistol["index"], pistol["root"], stem), group, loop, pistol["root"]) for name, stem, group, loop in PISTOL_CLIPS]
    for name, path, group, loop, root in jobs:
        key = path.as_posix()
        if key not in cache:
            cache[key] = append_clip(doc, binary, by_name, path, datamodel_v2, loop, upper_body=group == DRAW_GROUP)
            cache[key]["name"] = name
        data = cache[key]
        alias_of = None if data["name"] == name else data["name"]
        if loop and (data["seam_deg"] >= SEAM_DEG or data["seam_cm"] >= SEAM_CM):
            raise SystemExit(f"{name}: seam {data['seam_deg']:.2f} deg / {data['seam_cm']:.2f} cm, not a clean loop")
        if loop and data["repaired"] and not alias_of:
            print(f"  seam repaired in {name}: {', '.join(data['repaired'])}")
        rel = path.relative_to(root).as_posix()
        cs2 = dict(source=rel, fps=30, frames=data["frames"], duration=round(data["duration"], 4), loop=loop, group=group)
        if alias_of:
            cs2["aliasOf"] = alias_of
        anim = dict(name=name, samplers=[], channels=[], extras=dict(cs2=cs2))
        for node, gl, tacc_i, vacc_i in data["rows"]:
            anim["channels"].append(dict(sampler=len(anim["samplers"]), target=dict(node=node, path=gl)))
            anim["samplers"].append(dict(input=tacc_i, output=vacc_i, interpolation="LINEAR"))
        doc["animations"].append(anim)
        contract.append(dict(name=name, duration=cs2["duration"], loop=loop, frames=data["frames"], group=group, source=rel,
                             aliasOf=alias_of, seamDeg=round(data["seam_deg"], 4) if loop else None,
                             seamCm=round(data["seam_cm"], 4) if loop else None, seamRepairedTracks=data["repaired"] if loop else []))
    for name, path, stance, crouched in holds:
        total = read_dmx(datamodel_v2, path)[1]
        tracks = hold_tracks(total, idles[stance][int(crouched)], by_name)
        cs2 = dict(source=path.relative_to(holds.root).as_posix(), fps=30, frames=1, duration=round(1 / 30, 4), loop=False, group=HOLD_GROUP, additive=True, stance=stance)
        pieces = None if crouched else hold_pieces(total)               # the pieces sit in the hands the same way crouched
        if pieces:
            cs2["pieces"] = pieces
        anim = dict(name=name, samplers=[], channels=[], extras=dict(cs2=cs2))
        if not tracks:                                                   # the class default: a zero delta keeps the clip valid
            tracks = [(by_name[GRIP_BONES[0]], "rotation", np.array([0.0, 0.0, 0.0, 1.0]))]
        add_static_tracks(doc, binary, anim, tracks, 1 / 30)
        doc["animations"].append(anim)
        contract.append(dict(name=name, duration=cs2["duration"], loop=False, frames=1, group=HOLD_GROUP, source=cs2["source"], aliasOf=None,
                             seamDeg=None, seamCm=None, seamRepairedTracks=[]))
    write_glb(out_path, doc, binary)
    return doc, contract


def main():
    args = parse_args()
    sys.path.insert(0, str(args.addon))
    from SourceIO.library.utils import datamodel_v2  # noqa: E402  (reads Valve DMX)
    index = index_dmx(args.dmx_root)
    if not index:
        raise SystemExit(f"no DMX files under {args.dmx_root}; export them with Source2Viewer-CLI (see --help)")
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    contracts = {}
    draws = DrawList(draw_clips(args.draw_root) if str(args.draw_root) not in ("", ".") and args.draw_root.exists() else [])
    draws.root = args.draw_root
    print(f"{len(draws)} draw clips ({len({p for _, p in draws})} DMX) from {args.draw_root}")
    knife = None
    if str(args.knife_root) not in ("", ".") and args.knife_root.exists():
        knife = dict(root=args.knife_root, index=index_dmx(args.knife_root))
        print(f"{len(KNIFE_CLIPS)} knife stance clips from {args.knife_root}")
    pistol = holds = idles = None
    if str(args.pistol_root) not in ("", ".") and args.pistol_root.exists():
        pistol = dict(root=args.pistol_root, index=index_dmx(args.pistol_root))
        print(f"{len(PISTOL_CLIPS)} pistol stance clips from {args.pistol_root}")
    if knife and pistol and args.idle_root.exists():
        pose = lambda index, root, stem: read_dmx(datamodel_v2, pick(index, root, stem))[1]
        rifle = index_dmx(args.idle_root)
        idles = {"rifle": [pose(rifle, args.idle_root, f"idle{c}_rifle") for c in ("", "_crouch")],
                 "knife": [pose(knife["index"], knife["root"], f"idle{c}_knife") for c in ("", "_crouch")],
                 "pistol": [pose(pistol["index"], pistol["root"], f"idle{c}_pistol") for c in ("", "_crouch")]}
    holds = DrawList(hold_clips(args.hold_root) if idles and str(args.hold_root) not in ("", ".") and args.hold_root.exists() else [])
    holds.root = args.hold_root
    print(f"{len(holds)} weapon holds from {args.hold_root}")
    for team in args.team:
        source = args.source_dir / f"{team}.before-animations.glb"
        if not source.exists():
            source = args.source_dir / f"{team}.glb"
        out_path = out_dir / f"{team}.glb"
        doc, contract = build_team(team, source, args.dmx_root, index, out_path, datamodel_v2, draws, knife, pistol, holds, idles)
        data = out_path.read_bytes()
        contracts[team] = contract
        elements = sum(a["count"] * {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}.get(a["type"], 1) for a in doc["accessors"])
        print(f"{team}: {source} ({source.stat().st_size:,} B) -> {out_path} ({len(data):,} B, +{len(data) - source.stat().st_size:,}), "
              f"{len(doc['animations'])} clips, {len(doc['accessors'])} accessors, {elements:,} accessor elements, sha256 {hashlib.sha256(data).hexdigest()}")
    if len({json.dumps(rows) for rows in contracts.values()}) != 1:
        raise SystemExit("the clip lists of the teams differ")
    first = next(iter(contracts.values()))
    contract_path = args.contract or out_dir / "clip-contract.json"
    contract_path.write_text(json.dumps(dict(fps=30, units="metres, seconds; quaternions x y z w", teams=sorted(contracts), clips=first), indent=1) + "\n", encoding="utf-8")
    print(f"{len(first)} clips -> {contract_path}")


if __name__ == "__main__":
    main()
