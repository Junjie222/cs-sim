# Making packs

These tools turn game files on your own computer into the map packs, weapons and shared files cs-sim reads. They read the game and never write into its folder. Run them from the repository root.

Everything goes into the library in Documents: `Documents\cs-sim`. Below, `$library` stands for it:

```powershell
$library = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "cs-sim"
```

Map packs are in `$library\maps`. Pictures, sounds and finishes are in `$library\game-files`; a path below that starts with `assets/` is inside that folder. Nothing taken from a game belongs in the repository.

## The maps of the game in one go

The app does this itself: **Set up maps** in an empty lobby makes Mirage, **Add maps** Dust II. It offers only what has been made and played from start to finish (`OFFERED_MAPS` and `OFFERED_WEAPONS` in `src/setup-steps.cjs`); start it from the source with `CSSIM_SETUP_ALL=1` to see everything. The same steps run from the command line, for all maps, without Git Bash and without an installed Python:

```powershell
node tools/setup/run-steps.mjs --cs2 "<Counter-Strike 2>" --library "$library" --tools "$library\setup\tools"
```

`<Counter-Strike 2>` is the folder that holds `game\csgo`. The free tools are downloaded into `--tools` the first time (`src/setup-tools.json` lists them with their hashes). `--dry-run` prints every command, `--maps de_nuke` makes one map (Mirage and Dust II without it), `--only <step>` and `--from <step>` run a part. The steps are in `src/setup-steps.cjs`.

Without an installed game, use `--steam <folder>` in place of `--cs2`. It fetches only the files the steps read from Steam, in an anonymous session: about 1.3 GB for Mirage with the weapons, players and sounds, and from 430 MB (Office) to 2.5 GB (Cache) for each map after it. The folder then holds a small `game\csgo` with ordinary VPK archives. The app does the same in `$library\setup\steam` and deletes the folder when the maps are made. `src/setup-needs.cjs` lists the files, `src/steam-fetch.cjs` fetches them, and `node tools/setup/small-game.mjs --cs2 "<Counter-Strike 2>" --out <folder>` makes the same small folder from an installed game, to check that list. After a change of the scripts, `python -X utf8 tools/setup/needs-tables.py --check` tells whether the list still fits. `node tools/bundle-steam.cjs` puts the fetcher and its packages into one file for the packaged app; packaging runs it.

Started from this repository, the app overlooks an installed game when `CSSIM_NO_CS2=1` is set. The packaged app ignores that.

Weapons, hands, players and sounds are made once, into `$library\shared`, and every map gets hard links to them. A map in the library is only replaced when the set-up made it. A library from before keeps its Mirage as the source of the weapons.

The other guns, knives and grenades of CS2 are added one by one: **More weapons** in the buy menu, or in the panel that adds a map. The app offers the knives and grenades so far, the command line all of them. The app fetches or reads only what the picked ones need, and makes them while you are in the lobby; during a round only a download goes on. A weapon goes into `$library\shared` and from there into every map the set-up made, and a map made later gets it too. Maps from before the set-up stay as they are, and a library whose Mirage is one of them is offered no weapons. No finishes come with them. From the command line, with the slot numbers of the app:

```powershell
node tools/setup/run-steps.mjs --cs2 "<Counter-Strike 2>" --library "$library" --tools "$library\setup\tools" --weapons 53,80
```

The two tables at the top of `src/setup-steps.cjs` say what each map and weapon takes. How a weapon is made is in [tools/cs2/base](cs2/base/README.md#one-more-weapon).

The first table has the maps that can be made, 18 of the 21 CS2 maps the app knows, with what each takes. Of `de_debris`, `de_eldorado` and `de_poseidon` the game has only a part: they name materials and models no archive holds. A map the game gets later needs a row there and one in `src/prepared-catalog.cjs`.

## CS2 maps

The set-up in the app is the normal way, see above. The scripts below are for working on how a map is made. They need Git Bash, Python, Node.js and Source 2 Viewer.

1. Make the first weapons, the players and their sounds with [tools/cs2/base](cs2/base/README.md). Every map takes them from Mirage. A computer that already has Mirage can skip this.
2. Build the maps with `tools/cs2/build-cs-maps.sh`, Mirage first:

```sh
CS2_DIR="<Counter-Strike 2>" tools/cs2/build-cs-maps.sh <work dir> de_mirage:Mirage de_inferno:Inferno
```

Returning to the menu, or **Check again** in the lobby, finds the new maps.

The same by hand, for one map: export its world with Source 2 Viewer's CLI (`-f maps/<map>/world.vwrld_c --gltf_export_format glb --gltf_export_materials`). Decompile its entities (`maps/<map>/entities/default_ents.vents_c`) with `-d`, and dump its physics (`maps/<map>/world_physics.vmdl_c`) with `-b PHYS` to a text file. Then run, from the repository root:

```powershell
py -3 tools/cs2/bake-lightmap.py <map>.vpk <map> <entities.vents> <prepared>/baked-irradiance.png --s2v <Source2Viewer-CLI.exe> --work <scratch dir>
py -3 tools/cs2/bake-sky.py <game>/csgo <map>.vpk <entities.vents> <prepared>/sky-panorama.png --s2v <Source2Viewer-CLI.exe> --work <scratch dir>
py -3 tools/cs2/pack-cs-map.py <export>/maps/<map>/world.glb <prepared>/scene.glb --entities <entities.vents> --keep-lightmap-uv
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$library\maps" <map> <Name> <map>.vpk
py -3 tools/cs2/extract-physics-ladders.py <physics.txt> > <prepared>/physics-ladders.json
node tools/cs2/derive-ladders.mjs <map> local-<name> --physics <prepared>/physics-ladders.json --write <prepared>/traversal.json
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$library\maps" <map> <Name> <map>.vpk
```

Blood splats use CS2's own blood decals: `py -3 tools/cs2/export-blood-decals.py` (same `--s2v` and `--vpk` defaults as the other tools) writes `assets/blood-decals/blood-atlas.png`. Without it, hits show the blood mist only. A body hit throws a floor spray past the victim (5-10 s) and splats the wall behind it, as in CS2.

`build-cs-maps.sh` takes any number of maps. It only reads the game, and a missing archive stops it. The work directory needs Source2Viewer-CLI in `source2viewer-cli/`. The script exports each map (it stops when less than 8 GB of disk space is left), then bakes the lighting and sky, packs, installs and derives ladders. It runs from the work directory, so Source 2 Viewer's side output stays there. Logs go to `<work dir>/<map>-*.log`.

The packer hides entities a competitive round never shows (disabled brushes and `prop_dynamic` barriers such as Wingman 2v2 walls/doors and Retakes blockers, plus rotating doors), gives each merged fragment its own vertices, drops UV sets no material samples and exporter data the app does not read, stores normals as 8-bit values and fits the scene under 448 MiB. Ladders come from the physics mesh's ladder volumes and from pairs of ladder-model rails; each one is kept only if a simulated player can climb it to the floor above. `node tools/cs2/ladder-check.mjs <map> local-<name>` re-runs that climb on an installed pack, `tools/cs2/tighten-ladder-reach.mjs <map> local-<name> --write` gives each ladder the shortest grab distance that still climbs (CS2 attaches only when the hull touches the ladder), and `tools/cs2/ladder-descend-check.mjs` walks off each top and climbs down (`PRESET=csgo-standard` checks Competitive's 0.78 ladder speed). **Baked lighting.** CS2 lights world surfaces with a baked lightmap (sky and bounce light) plus the live sun, darkened by a baked sun shadow. `bake-lightmap.py` turns the map's `irradiance` and `direct_light_shadows` lightmaps into a 4096 layer (sky light relative to the sun's brightness in RGB, the sun shadow in alpha), and `--keep-lightmap-uv` keeps the matching atlas coordinates on lightmapped surfaces (Source 2 Viewer writes them as the last UV set, which is `TEXCOORD_2` on surfaces with a second texture mapping; the packer stores them as `TEXCOORD_1`). With `--layers <dir>` it also writes the CS2-fidelity layers: the sun shadow at the atlas's native size in its own 8-bit file (`baked-sun-shadow.png`, the channel `bakedshadowindex` names, gutters filled by masked dilation) and the irradiance as RGBM (`baked-irradiance-rgbm.png`); pass `-` as the output to skip the older combined layer. `tools/cs2/install-baked-lighting.py <pack dir> <layers dir>` adds them to an installed pack as new files under `source-baked-lighting/` with a `baked-lighting.json` descriptor bound to the pack's scene, and never touches existing files. The app uses them when present (filtering the shadow with a 4-tap B-spline on 8192 atlases, a single bilinear tap otherwise) and falls back to the combined layer when they are not. Props keep the sun and sky fill, as light probes light them in CS2. **Stationary lights.** CS2 does not bake every lamp: a `light_barn` or `light_omni2` with `directlight 3` is lit live and only its shadow is baked, into one of the other channels of `direct_light_shadows` (Train's lamps, Nuke, Ancient, Overpass). `py -3 tools/cs2/install-stationary-lights.py <pack dir> <entities.vents> --vpk <map>.vpk --pak <csgo>/pak01_dir.vpk --s2v <Source2Viewer-CLI.exe> --work <scratch dir>` (or `--decoded` and `--cookies` for files already decoded) writes each light as the constants of CS2's barn-light loop, the shadow channels (gutters filled, at most 4096) and the light cookies into `source-baked-lighting/stationary-*`, pinned to the scene like the other layers; `--check` prints what each light puts on the floor under it. The world shader then adds them to the baked light: inside the light's frustum and box, colour times the near and far skirts, the inverse square from the frustum's apex, the distance and angle fades, the baked shadow, the soft edge or cookie and N·L. Only the diffuse light is drawn (no highlight), on lightmapped surfaces only; `globalThis.strafeCsStationaryLights = 'off'` before a map loads leaves them out for comparison. **Sky.** `bake-sky.py` turns the panorama named by the map's `env_sky` into a 2048×1024 sky layer, turned by the entity's yaw and scaled by its brightness; below the horizon, which CS2 covers with 3D skybox scenery, it fades to the horizon haze. Distant geometry fogs toward that haze, and the editor's looks dim and fog the sky. Maps whose sky only lights the scene (Ancient) keep a gradient sky. Water, glass and sealing surfaces, which export as blank white materials, are shaded from their CS2 parameters in the app. **Only above Original detail:** `csgo_environment_blend` surfaces (much of Inferno, Ancient, Overpass and Train) show both their layers, and `csgo_environment` texture tints are applied. Original shows only the first layer and no tints. In CS2 the second layer's weight is `TEXCOORD4.x` (`saturate(x * 1.1 - 0.05)`) shaped by both layers' height maps (red channel), and each layer's `g_vTextureColorTint` applies only where its height map's green channel (the tint mask, after `g_fTintMaskContrast`/`Brightness`) allows (Source 2 Viewer's `Renderer/Shaders/csgo/csgo_environment_blend.frag.slang` is the reference). The installer links the CS2 armory, sounds and team models from the Mirage pack and adds the lighting layer when it exists. The second install pins the derived ladders to the scene. Register the map in `src/prepared-catalog.cjs` with `external: true`. For a hand-built pack whose manifest carries more than the installer writes (Mirage's collision, entities and breakable vents), pack and bake as above and run `py -3 tools/cs2/replace-cs-scene.py <pack dir> <prepared>` instead of the installer: it swaps the scene, adds the lighting layer, re-pins the sites, ladders and props to the new scene and keeps the previous manifest and scene as `*.before-baked-lighting`.

The steps the build script does beyond the ones above, and settings for it, are environment variables: `CS_STAGE=install` uses a finished export, `CS_STEPS=bake,pack,finish` runs a part of the build, `CS_LOCK` names a script that wraps the heavy steps, `CS_EXPORTS` moves a finished export to another drive, and `CS_MIN_FREE_GB` stops the build before the disk is full.

A pack's `source-sites/sites.json` carries the map's own data: spawns, bomb sites with their boxes, hostage rescue zones, buy zones and named places. `tools/cs2/extract-map-zones.py` writes `zones.json` from a CS2 VPK or a CS:GO BSP, and `py -3 tools/cs2/install-cs-map.py --sites <zones.json> <pack dir>` updates an installed pack without touching its scene. `tools/cs2/extract-overviews.py <game/csgo> <codes...>` (or `<csgo game/csgo> --csgo [names]`) writes the radar pictures.

`node tools/cs2/fix-ladder-landings.mjs <codename> ... [--from <backup folder>] [--write <backup folder>]` climbs every ladder of an installed pack with the app's own movement code and reports or corrects where it leads. Without `--write` it changes nothing. With it, it backs up `traversal.json` and `map-manifest.json` and updates the manifest hash. `COLLISION_CACHE` may name a folder with cached collision grids. `derive-ladders.mjs` uses the same search for new packs.

## World detail layers

World detail above Original reads three extra folders of an installed CS2 pack, made from the game's own files. The scene and the manifest stay as they are. Each layer names the scene it was made for, so run the tools again after repacking a scene; until then the old layer is ignored.

```powershell
python tools/cs2/pack-source-textures.py <game dir> <pack dir> --2048
python tools/cs2/pack-source-light.py <game dir> <pack dir>
python tools/cs2/pack-source-skybox.py <game dir> <pack dir>
```

The first writes `source-textures/`: the game's compressed textures, one row per material, and the vertex paint and second UV set that `scene.glb` lacks. It takes about 170-760 MiB and 0.5-3 minutes per map and needs numpy, lz4, pillow and texture2ddecoder. `--all <maps dir>` covers every installed map the game folder has, `--exports <dir>` says where the `<code>-export` folders are, `--2048` adds the Ultra level, and `--out <dir>` builds without installing. The second writes the map's baked light with its probes and cubemaps, the third the scenery behind the map. The nine Active duty maps have these layers here. Overlays, glass, water, effects, unlit, parallax and animated materials keep the Original drawing. Tests: `python tools/cs2/test_world_layers.py` and `python tools/cs2/test_source_light.py`.

## CS:GO maps

CS:GO maps are converted straight from the game files, without Blender. Run this from the repository root in Git Bash:

```bash
CSGO_PY=<python with numpy and Pillow> bash tools/csgo/build-csgo-maps.sh <game>/csgo <work folder> [map ...]
```

The script converts and installs each map and keeps a log and a report per map in the work folder. Its settings are environment variables:

| Variable | Meaning |
| --- | --- |
| `CSGO_PY` | The Python to use |
| `CSGO_MIN_FREE_GB` | Stop when the drive has less space than this (12 by default) |
| `CSGO_SKIP_DONE=1` | Skip packs already made by the current converter |
| `CSGO_FAST` | A folder on a fast disk for temporary files |
| `CSGO_LOCK` | A script that wraps the heavy steps |
| `CSGO_ALLOW_MISSING` | Install although game archives are missing |
| `CSGO_MAPS_ROOT` | Where packs go |

Packs are named `csgo_<map>` so they stand beside the CS2 versions, and the lobby says "Mirage (CS:GO)" where both exist. Armory, sound and team files are hard links to the installed Mirage pack. `tools/csgo/preview.py <pack> <picture>` draws a contact sheet on the CPU. Maps listed in `heldMaps` in `src/prepared-catalog.cjs` are installed but not shown.

Glass and windows on CS:GO maps show their environment map, and Nuke's window rows glow as in the game. The data is `windows` in a pack's `source-environment/environment.json`. The converter writes it; for an installed pack run `python tools/csgo/windows.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>`. A pack without the entry is drawn as before. For a comparison set `globalThis.strafeCsWindows = 'off'` before the map loads.

These add or renew one layer of a pack that is already installed, and back up what they change: `ambient.py` (light on players and weapons), `exposure.py` (eye adaptation), `prop_lamps.py` (lamps on props) and `breakables.py --pack <pack folder> --backup <folder>` (props that break). `node tools/csgo/check-breakables.mjs <codename>` shoots every breakable of an installed map without opening the app.

## Map pictures, sounds and effects

Map pictures and badges live in `assets/map-thumbs` (`<code>.jpg`, 1280 x 720, and `badge-<code>.png`). `node tools/cs2/export-map-pictures.mjs [--csgo <CS:GO pak01_dir.vpk>] [code ...]` exports the games' own map screenshots and badges from local game files. For maps that have none, `npm run build && node tools/smoke/capture-map-thumbs.mjs [code ...]` photographs every installed map without a picture, off screen; contact sheets land in `build/thumb-capture`, and `--pick <n> <code>` swaps in another shot without starting the app. A map without a picture shows a plain tile.

These come from your own game files and are not in git. Without them the app still runs, but what they hold is missing:

| Command | Writes |
| --- | --- |
| `python tools/cs2/extract-world-audio.py` | `assets/audio/world`: the sounds placed in the world (549 samples, 9 MB) |
| `python tools/cs2/export-impact-fx.py` | `assets/impact-fx` (4 MB) and `src/impact-fx-table.mjs`: bullet marks, dust and sparks |
| `python tools/cs2/export-utility-assets.py` | `assets/utility`: fire, explosion and smoke pictures. Without them smoke still hides and flashes still blind |
| `node tools/cs2/export-kill-feed-icons.mjs` | `assets/kill-feed/icons.json`: the kill feed's own icons |
| `python tools/cs2/export-hud-pictures.py --s2v <Source2Viewer-CLI.exe> --work <folder> [code ...]` | `assets/scope`, `assets/scaleform` and `assets/map-thumbs`: the scope ring, the HUD's weapon icons and the pictures of the maps named |
| `python tools/cs2/export-step-sounds.py --s2v <Source2Viewer-CLI.exe> --work <folder>` | `assets/audio/steps`: footsteps, landings and ladders. Without them steps are silent |
| `python tools/cs2/build-legacy-pov.py` | `assets/legacy-pov` (65 MB): stock weapon sheets for the CS:GO viewmodels. `--csgo <CS:GO pak01_dir.vpk> --force` gives the AWP its stock olive paint from the game's own textures |

After a CS2 update, regenerate the weapon numbers with `node tools/cs2/export-weapon-data.mjs` and `node tools/cs2/export-hitboxes.mjs`.

## Prepared CS2 weapons

To add one weapon to a library the app's set-up made, see "One more weapon" in [tools/cs2/base/README.md](cs2/base/README.md). The five weapon helpers fill armory slots 46-73 (the five extra pistols, Dual Berettas and every remaining rifle, sniper, SMG, shotgun and heavy) from the game's own viewmodels. Source 2 Viewer's CLI exports each `weapons/models/<weapon>/*.vmdl_c` with `--gltf_export_format glb --gltf_export_materials` into the export directory. The helpers take these locations separately:

- Game: the installed Counter-Strike 2, passed with `--cs2` or `CS2_DIR`.
- CLI: `build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe`. Run it from that folder, because it writes `exceptions.txt` into its working directory.
- Export directory: `build/counter-strike-export/weapon-export-raw`, laid out as `weapons/models/<weapon>/weapon_*.glb` after export.
- Packs directory: `<library>\maps`, where the installed `de_*` packs live.

Run the helpers from the repository root. If a tool says an archive is missing, verify the game files in Steam.

`tools/cs2/prepare-weapon-armory.py` is the end-to-end step. It packs the whole slot table from `build/counter-strike-export/weapon-export-raw/weapons/models/<weapon>/weapon_*.glb` into `build/counter-strike-export/weapon-stage/slot-<n>.glb` with `pack-held-model.py`, reusing a staged model that is newer than its export. Add `--pov` to build each first-person viewmodel with `assemble-weapon-pov.py`, using `slot-0-pov.glb` for long guns and `slot-32-pov.glb` for the pistols, and `--templates <pack>` to take those rigs from a pack other than Mirage. `--only 51,52` limits the slots, `--max-texture` defaults to 4096 for the held models, and the export, stage and template paths below are their defaults. Add `--install` to install every packed slot with `install-weapon.py` into each installed `de_*` pack:

```powershell
py -3 tools/cs2/prepare-weapon-armory.py --export build/counter-strike-export/weapon-export-raw --stage build/counter-strike-export/weapon-stage --pov --templates "$library\maps\de_mirage\source-armory" --install
```

For one model, `pack-held-model.py` keeps the HD body and drops the legacy one when the export has both (`--keep-legacy` keeps both), drops texture slots and images the surviving meshes never sample, downsamples the embedded PNGs to `--max-texture` (1024 by default), wraps the scene in a `HeldModel` node at the grip and adds the `Muzzle` node the app reads. The muzzle defaults to the front of the barrel measured from the mesh; `--grip x,y,z` and `--muzzle x,y,z` override either point, and `--no-muzzle` is for melee models. It refuses to write a model at the app's 64 MiB gate.

```powershell
py -3 tools/cs2/pack-held-model.py build/counter-strike-export/weapon-export-raw/weapons/models/m4a4/weapon_rif_m4a4.glb build/counter-strike-export/weapon-stage/slot-51.glb --max-texture 4096
```

`assemble-weapon-pov.py` swaps a packed model into an installed CS2 first-person rig. It hides the template's `Weapon_*` meshes without removing nodes, merges the held model under the `wpn` socket (or `--socket`), moves the muzzle to the weapon bone and retargets the `Weapon_*` animation channels to the merged bones of the same name, so the rig's draw, fire and reload clips drive the new weapon. The template must be a first-person rig from an installed pack, and the output is held to the same 64 MiB gate.

```powershell
py -3 tools/cs2/assemble-weapon-pov.py --slot 51 --held build/counter-strike-export/weapon-stage/slot-51.glb --template "$library\maps\de_mirage\source-armory\slot-0-pov.glb" --out build/counter-strike-export/weapon-stage/slot-51-pov.glb
```

`install-weapon.py` copies `slot-<n>.glb` and, with `--pov`, `slot-<n>-pov.glb` into `source-armory/` in every installed `de_*` pack and replaces that slot's `armory[]` entry with the SHA-256 of the installed bytes, keeping the list sorted and every other entry untouched. The first install of a slot into a pack saves `map-manifest.before-armory-<slot>.json` beside its manifest. `--maps-dir` defaults to `<library>\maps`, `--only de_mirage,de_nuke` limits the packs, and `--first-person-offset x,y,z` adds the viewmodel offset to the entry.

```powershell
py -3 tools/cs2/install-weapon.py --slot 51 --name "M4A4" --model build/counter-strike-export/weapon-stage/slot-51.glb --pov build/counter-strike-export/weapon-stage/slot-51-pov.glb --maps-dir "$library\maps"
```

## CS2 animation, audio and glove parity

Every installed Counter-Strike pack, of both games, carries the same 62-slot armory: the six original guns, the 28 packed CS2 guns (slots 46-73) and the 17 CS2 knives (slots 74-90). Every one of the 62 slots has a hash-pinned first-person rig with the full clip contract (`idle`, `equip`, `fire`, `reload`, `inspect` for guns; `idle`, `equip`, `fire`, `secondary`, `inspect` for knives; `idle`, `equip`, `fire`, `inspect` for grenades). Slots 46-90 now play CS2's viewmodel clips instead of the original template rigs: `tools/cs2/swap-pov-clips.py` rebuilds one slot at a time from that weapon's decoded clips (see its docstring for `--slot`, `--held`, `--template`, `--clips` and `--out`), with `--profile gun` for the 28 gun viewmodels (`idle`, `draw`, `shoot1`, `reload`, `lookat01`; M4A1-S shares the M4A4 set, and G3SG1, M249 and Dual Berettas fall back to a same-weapon stem for one clip each) while keeping the held model's merged `Muzzle` at the true barrel position, and `--profile knife` for the 17 knives. The game's own audio is installed per pack as `armoryAudio` (431 clip entries, 419 unique WAV files, covering every slot's fire, equip, reload, zoom, swing, hit and stab actions), and the seven exported glove layers (`glove-sporty`, `glove-slick`, `glove-specialist`, `glove-handwrap`, `glove-motorcycle`, `glove-bloodhound`, `glove-brokenfang`) sit beside `ct-hands.glb` under `source-teams/`.

Audit the installed packs' sounds with `python tools/cs2/audit-weapon-audio-parity.py` (coverage and content hashes).

## CS2 knives

The 17 knives in slots 74-90 use their own end-to-end helper, `tools/cs2/prepare-knife-armory.py`. It reads `weapons/models/knife/knife_<name>/weapon_knife_<name>.glb` from the export directory and packs a held model with `pack-held-model.py`: a CS2 knife ships a single `body_legacy` mesh, so the legacy body is kept, no `Muzzle` is written, and `--max-texture` defaults to 4096. `--pov` first builds each template-swapped first-person model from the installed Karambit rig, `de_mirage/source-armory/slot-12-pov.glb`; each slot's POV is then rebuilt by running `tools/cs2/swap-pov-clips.py --profile knife` with that slot's packed model, the Karambit template and the decoded knife clips, and reinstalling it with `install-weapon.py --pov`, so each knife's `idle`, `equip`, `fire`, `secondary` and `inspect` clips come from its own decoded CS2 viewmodel set (Navaja uses its documented `heavy_backstab_navaja` clip for `secondary`). `--install` writes every packed knife into all installed `de_*` packs through `install-weapon.py`, and `--only 74,75` limits the slots:

```powershell
py -3 tools/cs2/prepare-knife-armory.py --pov --install
```

For one knife, `assemble-knife-pov.py` performs the melee template swap. It hides the template knife without deleting it, renames the hidden `Weapon_*` subtree to `Template_*` so the clips cannot bind to the old knife, merges the packed knife under the rig's `wpn` socket and keeps the template's clips. The template must carry `idle` and `equip` plus `fire` or `secondary`; `--socket` changes the weapon socket, `--prefix` the merged bone prefix, and `--report` writes the channel and triangle counts. The installed knives then use their own CS2 clip sets through `swap-pov-clips.py --profile knife`. A knife that ships no `weapon_offset` bone gets an identity offset node under its root, so a rig's offset channel still swings the whole blade:

```powershell
py -3 tools/cs2/assemble-knife-pov.py --slot 74 --held build/counter-strike-export/weapon-stage/slot-74.glb --template "$library\maps\de_mirage\source-armory\slot-12-pov.glb" --out build/counter-strike-export/weapon-stage/slot-74-pov.glb
```

`pack-knife-model.py` is the lower-level packer for the knife roster. It takes the grip from the export's `weapon` bone, keeps the legacy body, writes no `Muzzle`, checks the `HeldModel` wrapper and the embedded PNGs, and refuses a model at the app's 64 MiB gate. It packs every requested slot even when a staged file already exists, so a rerun is deterministic:

```powershell
py -3 tools/cs2/pack-knife-model.py --only 74,90
```

Both helpers read fixed, append-only tables. To add a gun, append its slot, display name and export folder to `WEAPONS` in `prepare-weapon-armory.py`, and the same slot with its magazine, damage, fire rate, run speed and category to `cs2Roster` in `src/prepared-catalog.cjs`. To add a knife, add it to `KNIVES` in both `prepare-knife-armory.py` and `pack-knife-model.py` and to `cs2Roster`. The loader accepts only slots named there, and saved takes and installed manifests refer to slots by number, so append the next free slot and never renumber an installed one.

## CS2 gloves

Counter-Terrorist hands use the embedded fingerless gloves until a hardknuckle layer is installed. `tools/cs2/install-gloves.mjs` takes the exported `glove_hardknuckle.glb` and a maps directory, embeds the PNGs that sit beside the GLB, drops the worldmodel mesh and writes `source-teams/ct-hands.glb` plus a `ct-hands.json` sidecar holding its file name and SHA-256 into every installed `de_*` pack that already has `source-teams/ct.glb`. It does not edit `map-manifest.json`:

```powershell
node tools/cs2/install-gloves.mjs <glove_hardknuckle.glb> "$library\maps"
```

The seven other glove layers come from `tools/cs2/install-glove-layers.mjs`. It packs the sporty, slick (Driver), specialist, handwrap, motorcycle, bloodhound and brokenfang exports from `build/glove-export-extra/` (and `build/counter-strike-export/glove-export/` for sporty) into `source-teams/glove-<layer>.glb` and a `.json` sidecar per layer in every `de_*` pack that has `source-teams/ct.glb`. It embeds each layer's PNGs and keeps both the `.viewmodel` and `.worldmodel` scene nodes, because the first-person binder uses the viewmodel parts and the third-person player rig uses the worldmodel parts. The maps directory defaults to `<library>\maps`; the script refuses to overwrite a different existing layer unless `--force` is passed, and leaves `ct-hands.*` and `map-manifest.json` alone:

```powershell
node tools/cs2/install-glove-layers.mjs
```

The app binds `ct-hands.glb` to the Counter-Terrorist default hands, and the **Hardknuckle (installed)** setting can bind it for either side; the Terrorist default remains the embedded fingerless set. The glove picker binds a kit's decoded colour and normal maps to whichever installed layer the kit belongs to; when no installed layer fits, the authored hands stay in use. `install-gloves.mjs` accepts only the hardknuckle viewmodel mesh, and it writes with exclusive create: to change an installed `ct-hands` layer, delete `source-teams/ct-hands.glb` and `ct-hands.json` from each pack first.
