#!/usr/bin/env bash
# Converts and installs CS:GO maps from the game files of CS:GO.
# usage (from the repository root, in Git Bash):
#   tools/csgo/build-csgo-maps.sh <csgo folder> <work dir> [<map> ...]
# <csgo folder> is the game's own csgo folder, which is only read: it holds maps/*.bsp and *.nav and pak01_*.vpk. Without map names it takes every map of the folder that
# src/prepared-catalog.cjs lists as csgo_<map>. Each map gets a log in <work dir>/logs; one that fails does not stop the rest.
# The display name comes from the catalog. The armory, sounds and team models are hard links to the installed de_mirage pack.
# $CSGO_PY is a Python with numpy and Pillow (default: python). $CSGO_MIN_FREE_GB (default 12) must stay free on the drive the
# packs go to. $CSGO_LOCK names a script that runs a command while nothing else heavy does. $CSGO_SKIP_DONE=1 leaves maps
# alone whose pack was made from this converter's current files. Maps with archives missing are reported and not installed.
# $CSGO_FAST is a folder on a fast drive (up to 4 GB, emptied at the end) for the map being converted; without it the work
# dir does everything, which takes several times as long when that is a USB disk.
set -uo pipefail
REPO="$(pwd)"
# Python needs a drive path (C:/...), which only Git Bash's pwd -W gives.
drive_path() { (cd "$1" && { pwd -W 2> /dev/null || pwd; }); }
GAME="$(drive_path "$1")"; shift
mkdir -p "$1/logs"; WORK="$(drive_path "$1")"; shift
PY="${CSGO_PY:-python}"
# The same rule as tools/library_path.py: the folder of the earlier name is used where it exists.
LIBRARY="$(cd "$REPO" && node --input-type=module -e "import { libraryFolder } from './tools/library-path.mjs'; console.log(libraryFolder().replaceAll('\\\\', '/'))")"
[ -n "$LIBRARY" ] || exit 1
MAPS_ROOT="${CSGO_MAPS_ROOT:-$LIBRARY/maps}"
MIN_FREE="${CSGO_MIN_FREE_GB:-12}"
log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$WORK/logs/build.log"; }
heavy() { if [ -n "${CSGO_LOCK:-}" ]; then bash "$CSGO_LOCK" "$@"; else "$@"; fi; }
# "<map>|<id>|<name>" of every CS:GO map in the catalog.
catalog() { node -e 'for (const m of require("./src/prepared-catalog.cjs").standardMaps) if (m.code.startsWith("csgo_")) console.log(`${m.code.slice(5)}|${m.id}|${m.name}`)' | tr -d '\r'; }
CATALOG="$(catalog)"
[ $# -gt 0 ] || set -- $(cut -d'|' -f1 <<< "$CATALOG")
FAST=""
if [ -n "${CSGO_FAST:-}" ]; then mkdir -p "$CSGO_FAST/strafe-csgo"; FAST="$(drive_path "$CSGO_FAST/strafe-csgo")"; trap 'rm -rf "$FAST"' EXIT; fi
VERSION="$(ls "$REPO"/tools/csgo/*.py | grep -v preview.py | xargs -d '\n' cat | sha1sum | cut -c1-12)"
failed=()
for map in "$@"; do
  entry="$(grep -m1 "^$map|" <<< "$CATALOG")"
  code="csgo_$map"; kept="$WORK/$code"; prepared="${FAST:-$WORK}/$code"; pack="$MAPS_ROOT/$code"; out="$WORK/logs/$map.log"
  if [ -z "$entry" ]; then log "$map: not in the catalog"; failed+=("$map"); continue; fi
  if [ ! -s "$GAME/maps/$map.bsp" ]; then log "$map: no BSP"; failed+=("$map"); continue; fi
  id="$(cut -d'|' -f2 <<< "$entry")"; name="$(cut -d'|' -f3 <<< "$entry")"
  if [ "${CSGO_SKIP_DONE:-}" = 1 ] && [ -s "$pack/map-manifest.json" ] && [ "$(cat "$kept/installed.txt" 2> /dev/null)" = "$VERSION" ]; then
    log "$map: already installed"; continue
  fi
  free_gb=$(df -BG --output=avail "$MAPS_ROOT" | tail -1 | tr -dc '0-9')
  if [ "$free_gb" -lt "$MIN_FREE" ]; then log "$map: stopping, only ${free_gb} GB free"; failed+=("$map"); break; fi
  mkdir -p "$prepared" "$kept"; rm -f "$kept/installed.txt" "$prepared/traversal.json"; : > "$out"
  log "$map: converting"
  cache="$WORK/cache"; source=()
  if [ -n "$FAST" ]; then
    # What one map read from the archives mostly serves the next one too, until it takes too much room.
    cache="$FAST/cache"; [ "$(du -sm "$cache" 2> /dev/null | cut -f1)" -lt 2500 ] 2> /dev/null || rm -rf "$cache"
    cp "$GAME/maps/$map.bsp" "$FAST/map.bsp" && source=(--bsp "$FAST/map.bsp")
  fi
  "$PY" "$REPO/tools/csgo/convert-map.py" "$GAME" "$map" "$code" "$prepared" --cache "$cache" "${source[@]}" >> "$out" 2>&1
  status=$?
  if [ $status -eq 3 ] && [ "${CSGO_ALLOW_MISSING:-}" != 1 ]; then log "$map: archives still missing, not installed"; failed+=("$map"); continue; fi
  if [ $status -ne 0 ] && [ $status -ne 3 ]; then log "$map: conversion failed ($(tail -1 "$out"))"; failed+=("$map"); continue; fi
  "$PY" "$REPO/tools/cs2/extract-map-zones.py" "$GAME/maps/$map.bsp" "$code" - "$prepared/zones.json" >> "$out" 2>&1 \
    || { log "$map: no zones ($(tail -1 "$out"))"; failed+=("$map"); continue; }
  "$PY" "$REPO/tools/csgo/fill-spawns.py" "$prepared/zones.json" >> "$out" 2>&1
  # A virus scanner can hold a file just as it is replaced: the installer may be run again as often as needed.
  install() {
    local try
    for try in 1 2 3; do
      "$PY" "$REPO/tools/cs2/install-cs-map.py" "$prepared" - "$MAPS_ROOT" "$code" "$name" "$GAME/maps/$map.bsp" >> "$out" 2>&1 && return 0
      sleep 4
    done
    return 1
  }
  install || { log "$map: install failed ($(tail -1 "$out"))"; failed+=("$map"); continue; }
  # The clips are pinned to the scene, and the ladders are climbed in the installed pack's own collision.
  "$PY" "$REPO/tools/csgo/install-clips.py" "$prepared/player-clips.json" "$pack" >> "$out" 2>&1
  if [ "$(tr -d ' \r\n' < "$prepared/physics-ladders.json")" != "[]" ]; then
    if heavy node "$REPO/tools/cs2/derive-ladders.mjs" "$code" "$id" --physics "$prepared/physics-ladders.json" --write "$prepared/traversal.json" >> "$out" 2>&1; then
      install || log "$map: ladders not installed"
    else log "$map: ladder derivation failed, installed without ladders"; fi
  fi
  # The scene, sky and lighting are in the pack now; the work dir keeps the small files that say how it was made.
  if [ -n "$FAST" ]; then cp "$prepared"/*.json "$kept/"; rm -rf "$prepared"; fi
  rm -rf "$kept/scene.glb" "$kept/baked-lighting-layers" "$kept/sky-panorama.png"
  echo "$VERSION" > "$kept/installed.txt"
  log "$map: installed, $(du -m "$pack/scene.glb" | cut -f1) MB scene, $(grep -o 'done: missing.*' "$out" | tail -1)"
done
log "finished; not installed: ${failed[*]:-none}"
