#!/usr/bin/env bash
# Exports, packs and installs CS2 maps from the installed game.
# usage (from the repository root, in Git Bash):
#   CS2_DIR="<Counter-Strike 2>" tools/cs2/build-cs-maps.sh <work dir> <codename:Name> [<codename:Name> ...]
# $CS2_DIR is the folder of the installed game, the one that holds game/csgo. It is only read, never written to: everything
# made here goes to the work dir (build/<name> in the repository will do). An archive that is missing stops the build, and
# "Verify integrity of game files" in Steam brings it back. pak01-full-index.txt in the work dir (index-vpk.py output) is
# built from the game's pak01_dir.vpk when missing or older than that. source2viewer-cli/ comes from $CS_TOOLS, by default
# the work dir. When $CS_PY is a Python with lz4, resolve-map-closure.py checks before the first export that every archive
# the maps need is there.
# $CS_STAGE=export stops after the world export. $CS_STAGE=install packs and installs a map whose export is already in the
# work dir (<codename>-export/maps/<codename>/world.glb) and exports only the ones that have none.
# $CS_LOCK names a script that runs a command while nothing else heavy does (<script> <command...>); the steps that take
# gigabytes of memory go through it. $CS_EXPORTS names a folder (another drive) that a map's export moves to once the map is
# installed, with a junction left in the work dir. Map packs install in the app's maps folder (see tools/library_path.py).
# $CS_STEPS (with CS_STAGE=install) runs a part of the build: any of bake, pack and finish, in that order over several calls.
# Each map is packed with its lightmap coordinates and gets a baked-lighting layer (bake-lightmap.py, plus the
# CS2-fidelity sun-shadow and RGBM layers of --layers), its sky
# panorama (bake-sky.py) and its environment layer (write-environment.mjs: light_environment, sky, fog, exposure and the
# master post_processing_volume's tone curve and colour-correction LUT). extract-map-zones.py adds the bomb sites, hostage,
# buy and rescue zones and place names, extract-player-clips.py the player-clip walls and install-stationary-lights.py the
# lights CS2 evaluates live.
set -uo pipefail
REPO="$(pwd)"
if [ $# -lt 2 ]; then echo 'usage: CS2_DIR="<Counter-Strike 2>" tools/cs2/build-cs-maps.sh <work dir> <codename:Name> [...]' >&2; exit 2; fi
if [ ! -f "${CS2_DIR:-}/game/csgo/pak01_dir.vpk" ]; then
  echo "Where is Counter-Strike 2? Set CS2_DIR to the folder of the installed game, the one that holds game/csgo." >&2; exit 1
fi
GAME_ROOT="$(cd "$CS2_DIR/game" && pwd)"
mkdir -p "$1"; WORK="$(cd "$1" && pwd)"; shift
TOOLS="$(cd "${CS_TOOLS:-$WORK}" && pwd)"
[ -n "$TOOLS" ] && [ -n "$WORK" ] || exit 1
case "$WORK/" in "$(dirname "$GAME_ROOT")"/*) echo "The work dir must not lie inside the game folder." >&2; exit 1;; esac
# Source 2 Viewer writes stray textures and exceptions.txt to its working directory.
cd "$WORK" || exit 1
S2V="$TOOLS/source2viewer-cli/Source2Viewer-CLI.exe"
GAME="$GAME_ROOT/csgo"
PY="${CS_PY:-}"
INDEX="$WORK/pak01-full-index.txt"
# The same rule as tools/library_path.py: the folder of the earlier name is used where it exists.
LIBRARY="$(cd "$REPO" && node --input-type=module -e "import { libraryFolder } from './tools/library-path.mjs'; console.log(libraryFolder().replaceAll('\\\\', '/'))")"
[ -n "$LIBRARY" ] || exit 1
MAPS_ROOT="$LIBRARY/maps"

log() { echo "[$(date +%H:%M:%S)] $*"; }
LOCK="${CS_LOCK:+$(cd "$REPO" && realpath "$CS_LOCK")}"
heavy() { if [ -n "$LOCK" ]; then bash "$LOCK" "$@"; else "$@"; fi; }

if [ ! -s "$INDEX" ] || [ "$GAME/pak01_dir.vpk" -nt "$INDEX" ]; then
  py -3 "$REPO/tools/cs2/index-vpk.py" "$GAME/pak01_dir.vpk" '.' > "$INDEX.tmp" && mv "$INDEX.tmp" "$INDEX"
fi

# Reports the archives of a list ("game/csgo/pak01_123.vpk" per line) that the installation lacks.
missing_archives() {
  local names verb=is; names="$(sed 's|.*/||' "$1" | tr -d '\r' | sort -u | paste -sd' ')"
  case "$names" in *' '*) verb=are;; esac
  log "${names// /, } $verb missing. Verify the game files in Steam."
}

export_world() {
  local code="$1" out="$2"
  "$S2V" -i "$GAME/maps/$code.vpk" --game "$GAME" -f "maps/$code/world.vwrld_c" \
    --gltf_export_format glb --gltf_export_materials --threads 4 -o "$out" > "$out.log" 2> "$out.log.err"
}

# With CS_STAGE=install a finished export is used as it is, and so are the archives it was made from.
exported() { [ "${CS_STAGE:-}" = install ] && [ -s "$WORK/$1-export/maps/$1/world.glb" ]; }
step() { [[ ",${CS_STEPS:-bake,pack,finish}," = *",$1,"* ]]; }
unfinished=0
for entry in "$@"; do exported "${entry%%:*}" || unfinished=1; done

# Source 2 Viewer stops at the first archive it cannot open; following the references first names them all.
if [ -n "$PY" ] && [ "$unfinished" = 1 ]; then
  codes=(); for entry in "$@"; do codes+=("${entry%%:*}"); done
  "$PY" "$REPO/tools/cs2/resolve-map-closure.py" "$GAME_ROOT" "$WORK/closure.txt" "${codes[@]}" \
    && [ -s "$WORK/closure.txt" ] && { missing_archives "$WORK/closure.txt"; exit 1; }
fi

for entry in "$@"; do
  code="${entry%%:*}"; name="${entry#*:}"
  id="local-$(echo "${code#*_}" | tr '[:upper:]' '[:lower:]')"
  out="$WORK/$code-export"
  prepared="$WORK/$code-prepared"
  entities="$WORK/$code-entities/maps/$code/entities/default_ents.vents"
  physics="$WORK/$code-physics-kv3.txt"
  mkdir -p "$out" "$prepared"
  log "$code: entities and physics"
  [ -s "$entities" ] && exported "$code" || "$S2V" -i "$GAME/maps/$code.vpk" -f "maps/$code/entities/default_ents.vents_c" -d -o "$WORK/$code-entities" > /dev/null 2>&1
  # Old maps keep their physics in a .vphys instead of the model's PHYS block.
  [ -s "$physics" ] && exported "$code" || "$S2V" -i "$GAME/maps/$code.vpk" -f "maps/$code/world_physics.vmdl_c" -b PHYS > "$physics" 2> /dev/null
  if ! exported "$code"; then
  free_gb=$(df -BG --output=avail "$WORK" | tail -1 | tr -dc '0-9')
  if [ "$free_gb" -lt 8 ]; then log "$code: stopping, only ${free_gb} GB free"; break; fi
  log "$code: export"
  export_world "$code" "$out"
  # The archive can be the game's own (csgo) or the engine's (core).
  grep -oE "(core|csgo)[\\/]+pak01_[0-9]{3}\.vpk'" "$out.log.err" | tr -d "'" | tr -s '\\' '/' | sort -u > "$WORK/$code-deps.txt"
  [ -s "$WORK/$code-deps.txt" ] || node "$REPO/tools/cs2/resolve-map-deps.mjs" "$out/maps/$code/world.glb" "$out.log" "$entities" "$INDEX" "$GAME" "$WORK/$code-deps.txt"
  if [ -s "$WORK/$code-deps.txt" ]; then missing_archives "$WORK/$code-deps.txt"; exit 1; fi
  fi
  if [ ! -s "$out/maps/$code/world.glb" ]; then log "$code: export failed"; continue; fi
  log "$code: exported $(du -sh "$out" | cut -f1)"
  [ "${CS_STAGE:-}" = export ] && continue
  free_gb=$(df -BG --output=avail "$WORK" | tail -1 | tr -dc '0-9')
  if [ "$free_gb" -lt "${CS_MIN_FREE_GB:-8}" ]; then log "$code: not installed, only ${free_gb} GB free"; break; fi
  if step bake; then
  log "$code: zones"
  rm -f "$prepared/zones.json"
  "${PY:-python}" "$REPO/tools/cs2/extract-map-zones.py" "$GAME/maps/$code.vpk" "$code" "$entities" "$prepared/zones.json" --s2v "$S2V" \
    > "$WORK/$code-zones.log" 2>&1 || log "$code: no zones ($(tail -1 "$WORK/$code-zones.log"))"
  # With CS_STAGE=install a stopped build goes on after a finished lighting bake: it is the longest step.
  if [ "${CS_STAGE:-}" = install ] && [ -s "$prepared/baked-irradiance.png" ] && [ "$prepared/lighting.done" -nt "$GAME/maps/$code.vpk" ] \
    && [ "$prepared/lighting.done" -nt "$REPO/tools/cs2/bake-lightmap.py" ]; then log "$code: lighting is baked already"; else
  log "$code: bake lighting"
  rm -rf "$prepared/baked-irradiance.png" "$prepared/baked-lighting-layers" "$prepared/lighting.done"
  heavy py -3 "$REPO/tools/cs2/bake-lightmap.py" "$GAME/maps/$code.vpk" "$code" "$entities" "$prepared/baked-irradiance.png" \
    --s2v "$S2V" --work "$WORK/$code-lightmaps" --layers "$prepared/baked-lighting-layers" > "$WORK/$code-bake.log" 2>&1 \
    && touch "$prepared/lighting.done" || { log "$code: bake failed, installing without baked lighting"; rm -rf "$prepared/baked-irradiance.png" "$prepared/baked-lighting-layers"; }
  rm -rf "$WORK/$code-lightmaps"
  fi
  log "$code: bake sky"
  rm -f "$prepared/sky-panorama.png"
  heavy py -3 "$REPO/tools/cs2/bake-sky.py" "$GAME" "$GAME/maps/$code.vpk" "$entities" "$prepared/sky-panorama.png" \
    --s2v "$S2V" --work "$WORK/$code-sky" > "$WORK/$code-sky.log" 2>&1 || log "$code: no sky panorama ($(tail -1 "$WORK/$code-sky.log"))"
  rm -rf "$WORK/$code-sky"
  log "$code: environment"
  rm -f "$prepared/environment.json"
  # The master volume's .vpost, the one write-environment.mjs records (a map can have several volumes).
  vpost=$(node "$REPO/tools/cs2/write-environment.mjs" --print-master-vpost "$entities" 2> /dev/null)
  post_args=()
  if [ -n "$vpost" ]; then
    rm -rf "$WORK/$code-post"
    "$S2V" -i "$GAME/maps/$code.vpk" -f "${vpost}_c" -d -o "$WORK/$code-post" > /dev/null 2>&1
    if [ ! -s "$WORK/$code-post/$vpost" ]; then
      "$S2V" -i "$GAME/pak01_dir.vpk" -f "${vpost}_c" -d -o "$WORK/$code-post" > /dev/null 2>&1
    fi
    [ -s "$WORK/$code-post/$vpost" ] && post_args=(--vpost "$WORK/$code-post/$vpost") || log "$code: no $vpost, environment without tone curve and LUT"
  fi
  rm -f "$WORK/$code-ambient.json"
  if [ -s "$prepared/baked-irradiance.png" ]; then
    py -3 "$REPO/tools/cs2/baked-ambient.py" "$prepared/baked-irradiance.png" "$WORK/$code-ambient.json" > /dev/null 2>&1 \
      && post_args+=(--baked-ambient "$WORK/$code-ambient.json") || log "$code: no baked ambient"
  fi
  node "$REPO/tools/cs2/write-environment.mjs" "$entities" "$code" "$prepared/environment.json" "${post_args[@]}" \
    > "$WORK/$code-environment.log" 2>&1 || log "$code: no environment layer ($(tail -1 "$WORK/$code-environment.log"))"
  fi
  if step pack; then
  log "$code: pack"
  rm -f "$prepared/scene.glb"
  heavy py -3 "$REPO/tools/cs2/pack-cs-map.py" "$out/maps/$code/world.glb" "$prepared/scene.glb" --entities "$entities" --keep-lightmap-uv \
    --cache "$WORK/$code-textures" > "$WORK/$code-pack.log" 2>&1 || { log "$code: pack failed"; continue; }
  rm -rf "$WORK/$code-textures"
  fi
  step finish || continue
  log "$code: install"
  py -3 "$REPO/tools/cs2/install-cs-map.py" "$prepared" "$entities" "$MAPS_ROOT" "$code" "$name" "$GAME/maps/$code.vpk" > "$WORK/$code-install.log" 2>&1 \
    || { log "$code: install failed"; continue; }
  log "$code: ladders"
  py -3 "$REPO/tools/cs2/extract-physics-ladders.py" "$physics" > "$prepared/physics-ladders.json" 2> "$WORK/$code-ladders.err"
  if heavy node "$REPO/tools/cs2/derive-ladders.mjs" "$code" "$id" --physics "$prepared/physics-ladders.json" --write "$prepared/traversal.json" > "$WORK/$code-ladders.log" 2>&1; then
    py -3 "$REPO/tools/cs2/install-cs-map.py" "$prepared" "$entities" "$MAPS_ROOT" "$code" "$name" "$GAME/maps/$code.vpk" >> "$WORK/$code-install.log" 2>&1
  else log "$code: ladder derivation failed, installed without ladders"; fi
  # Both layers are pinned to the installed scene, so they come last.
  log "$code: player clips and stationary lights"
  rm -f "$MAPS_ROOT/$code/source-clips/player.json"
  heavy py -3 "$REPO/tools/cs2/extract-player-clips.py" "$physics" "$MAPS_ROOT/$code" > "$WORK/$code-clips.log" 2>&1 \
    || log "$code: no player clips ($(tail -1 "$WORK/$code-clips.log"))"
  heavy py -3 "$REPO/tools/cs2/install-stationary-lights.py" "$MAPS_ROOT/$code" "$entities" --vpk "$GAME/maps/$code.vpk" --pak "$GAME/pak01_dir.vpk" \
    --s2v "$S2V" --work "$WORK/$code-stationary" > "$WORK/$code-stationary.log" 2>&1 || log "$code: no stationary lights ($(tail -1 "$WORK/$code-stationary.log"))"
  rm -rf "$WORK/$code-stationary" "$WORK/$code-post"
  if [ -n "${CS_EXPORTS:-}" ] && [ ! -L "$out" ]; then
    mkdir -p "$CS_EXPORTS" && cp -r "$out" "$CS_EXPORTS/" && rm -rf "$out" \
      && cmd //c mklink //J "$(cygpath -w "$out")" "$(cygpath -w "$CS_EXPORTS/$code-export")" > /dev/null && log "$code: export moved to $CS_EXPORTS"
  fi
  log "$code: done"
done
log "all done"
