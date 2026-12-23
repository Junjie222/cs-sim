#!/usr/bin/env bash
# Exports, packs and installs CS2 maps from a local depot download.
# usage (from the repository root, in Git Bash):
#   tools/cs2/build-cs-maps.sh <work dir> <codename:Name> [<codename:Name> ...]
# The work dir holds mirage-steam/game/csgo (the depot files) and pak01-full-index.txt (index-vpk.py output; built from
# pak01_dir.vpk when missing). depot-downloader/ and source2viewer-cli/ come from $CS_TOOLS, by default the work dir.
# $CS_DEPOT names another depot folder (the one that holds game/csgo), by default <work dir>/mirage-steam. When $CS_PY is a
# Python with lz4, resolve-map-closure.py finds every archive the maps need before the first export.
# $CS_SEED names another csgo folder whose pak01 archives are copied and validated before anything is downloaded.
# $CS_STAGE=export stops after the world export. $CS_STAGE=install packs and installs a map whose export is already in the
# work dir (<codename>-export/maps/<codename>/world.glb) and exports only the ones that have none.
# $CS_LOCK names a script that runs a command while nothing else heavy does (<script> <command...>); the steps that take
# gigabytes of memory go through it. $CS_EXPORTS names a folder (another drive) that a map's export moves to once the map is
# installed, with a junction left in the work dir. Map packs install under Documents\cs-sim\maps.
# $CS_STEPS (with CS_STAGE=install) runs a part of the build: any of bake, pack and finish, in that order over several calls.
# Each map is packed with its lightmap coordinates and gets a baked-lighting layer (bake-lightmap.py, plus the
# CS2-fidelity sun-shadow and RGBM layers of --layers), its sky
# panorama (bake-sky.py) and its environment layer (write-environment.mjs: light_environment, sky, fog, exposure and the
# master post_processing_volume's tone curve and colour-correction LUT). extract-map-zones.py adds the bomb sites, hostage,
# buy and rescue zones and place names, extract-player-clips.py the player-clip walls and install-stationary-lights.py the
# lights CS2 evaluates live.
set -uo pipefail
REPO="$(pwd)"
WORK="$(cd "$1" && pwd)"; shift
TOOLS="$(cd "${CS_TOOLS:-$WORK}" && pwd)"
DEPOT="$(cd "${CS_DEPOT:-$WORK/mirage-steam}" && pwd)"
SEED="${CS_SEED:-}"
[ -n "$TOOLS" ] && [ -n "$DEPOT" ] || exit 1
# Source 2 Viewer writes stray textures and exceptions.txt to its working directory.
cd "$WORK" || exit 1
S2V="$TOOLS/source2viewer-cli/Source2Viewer-CLI.exe"
DD="$TOOLS/depot-downloader/DepotDownloader.exe"
GAME="$DEPOT/game/csgo"
PY="${CS_PY:-}"
INDEX="$WORK/pak01-full-index.txt"
MAPS_ROOT="$USERPROFILE/Documents/cs-sim/maps"

log() { echo "[$(date +%H:%M:%S)] $*"; }
LOCK="${CS_LOCK:+$(cd "$REPO" && realpath "$CS_LOCK")}"
heavy() { if [ -n "$LOCK" ]; then bash "$LOCK" "$@"; else "$@"; fi; }

if [ ! -s "$INDEX" ]; then
  py -3 "$REPO/tools/cs2/index-vpk.py" "$GAME/pak01_dir.vpk" '.' > "$INDEX.tmp" && mv "$INDEX.tmp" "$INDEX"
fi

# Fetches the depot files a list names. An archive the seed folder has is copied first; DepotDownloader then validates
# it chunk by chunk and downloads only what changed since the seed was taken.
fetch() {
  local list="$1" steam_log="$2" file validate=()
  if [ -n "$SEED" ]; then
    while read -r file; do
      [ -n "$file" ] && [ ! -f "$DEPOT/$file" ] && [ -f "$SEED/${file#game/csgo/}" ] || continue
      mkdir -p "$(dirname "$DEPOT/$file")"
      cp "$SEED/${file#game/csgo/}" "$DEPOT/$file"
      validate=(-validate)
    done < "$list"
  fi
  "$DD" -app 730 -depot 2347770 -filelist "$list" -dir "$DEPOT" "${validate[@]}" > "$steam_log" 2>&1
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

# Source 2 Viewer names one missing archive per run; following the references first finds them all in two or three rounds.
if [ -n "$PY" ] && [ "$unfinished" = 1 ]; then
  for round in 1 2 3 4 5 6; do
    codes=(); for entry in "$@"; do codes+=("${entry%%:*}"); done
    "$PY" "$REPO/tools/cs2/resolve-map-closure.py" "$DEPOT/game" "$WORK/closure.txt" "${codes[@]}" || break
    [ -s "$WORK/closure.txt" ] || break
    log "closure round $round: $(wc -l < "$WORK/closure.txt") archives"
    fetch "$WORK/closure.txt" "$WORK/closure-steam.log"
  done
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
  # Source 2 Viewer stops at the first archive it cannot open, so keep fetching what it names.
  node "$REPO/tools/cs2/resolve-map-deps.mjs" - - "$entities" "$INDEX" "$GAME" "$WORK/$code-deps.txt"
  if [ -s "$WORK/$code-deps.txt" ]; then
    log "$code: entity models need $(wc -l < "$WORK/$code-deps.txt") archives"
    fetch "$WORK/$code-deps.txt" "$WORK/$code-deps-steam.log"
  fi
  previous=""
  for pass in $(seq 1 200); do
    export_world "$code" "$out"
    # The archive can be the game's own (csgo) or the engine's (core).
    missing=$(grep -oE "(core|csgo)[\\/]+pak01_[0-9]{3}\.vpk'" "$out.log.err" | head -1 | tr -d "'" | tr -s '\\' '/')
    if [ -z "$missing" ]; then
      node "$REPO/tools/cs2/resolve-map-deps.mjs" "$out/maps/$code/world.glb" "$out.log" - "$INDEX" "$GAME" "$WORK/$code-deps.txt"
      [ -s "$WORK/$code-deps.txt" ] || break
    else
      echo "game/$missing" > "$WORK/$code-deps.txt"
    fi
    if [ "$(cat "$WORK/$code-deps.txt")" = "$previous" ]; then log "$code: could not fetch $previous"; break; fi
    previous="$(cat "$WORK/$code-deps.txt")"
    free_gb=$(df -BG --output=avail "$WORK" | tail -1 | tr -dc '0-9')
    if [ "$free_gb" -lt 8 ]; then log "$code: stopping, only ${free_gb} GB free"; break 2; fi
    log "$code: pass $pass needs $(paste -sd' ' "$WORK/$code-deps.txt")"
    fetch "$WORK/$code-deps.txt" "$WORK/$code-deps-steam.log"
  done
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
      archive=$(grep -m1 -F " ${vpost}_c" "$INDEX" | cut -d' ' -f1)
      if [ -n "$archive" ] && [ ! -f "$GAME/pak01_$archive.vpk" ]; then
        echo "game/csgo/pak01_$archive.vpk" > "$WORK/$code-post-deps.txt"
        fetch "$WORK/$code-post-deps.txt" "$WORK/$code-deps-steam.log"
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
