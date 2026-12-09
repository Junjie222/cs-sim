#!/usr/bin/env bash
# Exports, packs and installs CS2 maps from a local depot download.
# usage (from the repository root, in Git Bash):
#   tools/cs2/build-cs-maps.sh <work dir> <codename:Name> [<codename:Name> ...]
# The work dir holds depot-downloader/, source2viewer-cli/, mirage-steam/game/csgo (the depot files)
# and pak01-full-index.txt (index-vpk.py output). Map packs install under Documents\cs-sim\maps.
# Each map is packed with its lightmap coordinates and gets a baked-lighting layer (bake-lightmap.py, plus the
# CS2-fidelity sun-shadow and RGBM layers of --layers), its sky
# panorama (bake-sky.py) and its environment layer (write-environment.mjs: light_environment, sky, fog, exposure and the
# master post_processing_volume's tone curve and colour-correction LUT).
set -uo pipefail
REPO="$(pwd)"
WORK="$(cd "$1" && pwd)"; shift
# Source 2 Viewer writes stray textures and exceptions.txt to its working directory.
cd "$WORK" || exit 1
S2V="$WORK/source2viewer-cli/Source2Viewer-CLI.exe"
DD="$WORK/depot-downloader/DepotDownloader.exe"
GAME="$WORK/mirage-steam/game/csgo"
INDEX="$WORK/pak01-full-index.txt"
MAPS_ROOT="$USERPROFILE/Documents/cs-sim/maps"

log() { echo "[$(date +%H:%M:%S)] $*"; }

export_world() {
  local code="$1" out="$2"
  "$S2V" -i "$GAME/maps/$code.vpk" --game "$GAME" -f "maps/$code/world.vwrld_c" \
    --gltf_export_format glb --gltf_export_materials --threads 4 -o "$out" > "$out.log" 2> "$out.log.err"
}

for entry in "$@"; do
  code="${entry%%:*}"; name="${entry#*:}"
  id="local-$(echo "${code#de_}" | tr '[:upper:]' '[:lower:]')"
  out="$WORK/$code-export"
  prepared="$WORK/$code-prepared"
  entities="$WORK/$code-entities/maps/$code/entities/default_ents.vents"
  physics="$WORK/$code-physics-kv3.txt"
  mkdir -p "$out" "$prepared"
  log "$code: entities and physics"
  "$S2V" -i "$GAME/maps/$code.vpk" -f "maps/$code/entities/default_ents.vents_c" -d -o "$WORK/$code-entities" > /dev/null 2>&1
  "$S2V" -i "$GAME/maps/$code.vpk" -f "maps/$code/world_physics.vmdl_c" -b PHYS > "$physics" 2> /dev/null
  # Source 2 Viewer stops at the first archive it cannot open, so keep fetching what it names.
  node "$REPO/tools/cs2/resolve-map-deps.mjs" - - "$entities" "$INDEX" "$GAME" "$WORK/$code-deps.txt"
  if [ -s "$WORK/$code-deps.txt" ]; then
    "$DD" -app 730 -depot 2347770 -filelist "$WORK/$code-deps.txt" -dir "$WORK/mirage-steam" > "$WORK/$code-deps-steam.log" 2>&1
  fi
  previous=""
  for pass in $(seq 1 200); do
    export_world "$code" "$out"
    missing=$(grep -oE "pak01_[0-9]{3}\.vpk'" "$out.log.err" | head -1 | tr -d "'")
    if [ -z "$missing" ]; then
      node "$REPO/tools/cs2/resolve-map-deps.mjs" "$out/maps/$code/world.glb" "$out.log" - "$INDEX" "$GAME" "$WORK/$code-deps.txt"
      [ -s "$WORK/$code-deps.txt" ] || break
    else
      echo "game/csgo/$missing" > "$WORK/$code-deps.txt"
    fi
    if [ "$(cat "$WORK/$code-deps.txt")" = "$previous" ]; then log "$code: could not fetch $previous"; break; fi
    previous="$(cat "$WORK/$code-deps.txt")"
    free_gb=$(df -BG --output=avail "$WORK" | tail -1 | tr -dc '0-9')
    if [ "$free_gb" -lt 8 ]; then log "$code: stopping, only ${free_gb} GB free"; break 2; fi
    log "$code: pass $pass needs $(paste -sd' ' "$WORK/$code-deps.txt")"
    "$DD" -app 730 -depot 2347770 -filelist "$WORK/$code-deps.txt" -dir "$WORK/mirage-steam" > "$WORK/$code-deps-steam.log" 2>&1
  done
  if [ ! -s "$out/maps/$code/world.glb" ]; then log "$code: export failed"; continue; fi
  log "$code: bake lighting"
  rm -rf "$prepared/baked-irradiance.png" "$prepared/baked-lighting-layers"
  py -3 "$REPO/tools/cs2/bake-lightmap.py" "$GAME/maps/$code.vpk" "$code" "$entities" "$prepared/baked-irradiance.png" \
    --s2v "$S2V" --work "$WORK/$code-lightmaps" --layers "$prepared/baked-lighting-layers" > "$WORK/$code-bake.log" 2>&1 || log "$code: bake failed, installing without baked lighting"
  rm -rf "$WORK/$code-lightmaps"
  log "$code: bake sky"
  rm -f "$prepared/sky-panorama.png"
  py -3 "$REPO/tools/cs2/bake-sky.py" "$GAME" "$GAME/maps/$code.vpk" "$entities" "$prepared/sky-panorama.png" \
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
      archive=$(grep -m1 -F " ${vpost}_c" "$INDEX" | cut -d' ' -f1)
      if [ -n "$archive" ] && [ ! -f "$GAME/pak01_$archive.vpk" ]; then
        echo "game/csgo/pak01_$archive.vpk" > "$WORK/$code-post-deps.txt"
        "$DD" -app 730 -depot 2347770 -filelist "$WORK/$code-post-deps.txt" -dir "$WORK/mirage-steam" > "$WORK/$code-deps-steam.log" 2>&1
      fi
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
  log "$code: pack"
  py -3 "$REPO/tools/cs2/pack-cs-map.py" "$out/maps/$code/world.glb" "$prepared/scene.glb" --entities "$entities" --keep-lightmap-uv \
    > "$WORK/$code-pack.log" 2>&1 || { log "$code: pack failed"; continue; }
  log "$code: install"
  py -3 "$REPO/tools/cs2/install-cs-map.py" "$prepared" "$entities" "$MAPS_ROOT" "$code" "$name" "$GAME/maps/$code.vpk" > "$WORK/$code-install.log" 2>&1 \
    || { log "$code: install failed"; continue; }
  log "$code: ladders"
  py -3 "$REPO/tools/cs2/extract-physics-ladders.py" "$physics" > "$prepared/physics-ladders.json" 2> "$WORK/$code-ladders.err"
  if node "$REPO/tools/cs2/derive-ladders.mjs" "$code" "$id" --physics "$prepared/physics-ladders.json" --write "$prepared/traversal.json" > "$WORK/$code-ladders.log" 2>&1; then
    py -3 "$REPO/tools/cs2/install-cs-map.py" "$prepared" "$entities" "$MAPS_ROOT" "$code" "$name" "$GAME/maps/$code.vpk" >> "$WORK/$code-install.log" 2>&1
  else log "$code: ladder derivation failed, installed without ladders"; fi
  log "$code: done"


done
log "all done"
