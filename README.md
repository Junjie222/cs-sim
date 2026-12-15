# cs-sim

An offline Windows sandbox for recording Source-style movement takes and turning them into clips. Play in practice or bot elimination, then film the take in the built-in editor with a free camera, keyframed camera paths and scene looks (night, dusk, fog, colour grades), and render it straight to an MP4.

cs-sim is an unofficial fan project. It reads your local map and weapon packs and operates offline. Competitive ground acceleration and grenade flight physics are adapted from [cs2.c](https://github.com/Infatoshi/cs2.c/tree/f871e709705d9fcb00e20cd5d5b0d9c443504396) under the MIT license.

## Play and record

Double-click `launch.bat` in the project folder and choose an installed map. It builds and runs the current source when the project tools are installed (`npm install`), and otherwise opens the packaged Windows release. It looks for maps in `Documents\cs-sim\maps\<codename>\map-manifest.json`. The map picker shows standard 5v5 maps. Older takes can still open when their map pack is installed.

With the local Mirage pack installed, choose **Mirage** and select **Terrorists** or **Counter-Terrorists**. Practice starts at that team's spawn. **1v5 Bots** uses the opposing team's models and spawns. Keys **1**, **2**, and **3** equip the pack's rifle, sidearm, and knife. A P250 appears in the Mirage armory when the installed pack includes its models, first-person animations, and audio. Mirage uses competitive movement with weapon-based run speeds and **Left Shift** to walk. **Auto bhop** is available in Movement. Shoot or knife either vent cover to open the passage. Ladders move like CS:GO's: walk into one to climb, look up or down to steer the climb, strafe to slide along it at full speed (looking about 45 degrees off it with W and a strafe key climbs about 1.4 times faster), back off it while standing on the floor to walk away, and jump to push straight off at 270 u/s. Climbing past the top hops you up onto the floor behind it, and walking out over the top of a ladder catches it so you can climb down. CS maps show no HUD beyond your crosshair and the movement indicators beneath it: speed, takeoff speed after a jump, and the eb, jb, ej and px binds while you hold them. A CS map opens with your starting weapons, and the rest of the armory loads in the background.

**Nuke** sits beside Mirage in the **CS2** tab once its pack is installed. It uses the same CS2 armory, weapon sounds and team models as Mirage. Nuke's rotating doors are open, and the pack excludes disabled Wingman and Retakes brushes. You can shoot through the breakable window panes and skylights. Nuke uses sun and sky lighting with additional ambient light indoors. The ladder tool uses the map's physics ladder markers when available and tests climb approaches against the installed scene. The shared armory includes the **AWP** with its native model, two-stage CS2 scope, draw/fire/reload/inspect animations and native sounds, and the **USP-S** with its native suppressed model and first-person clips. Counter-Terrorist practice starts with the USP-S; enemy armour (off, Kevlar, or Kevlar + Helmet) is in Settings > General > Targets.

**Vertigo** follows Mirage and Nuke. Practice lets you start on either spawn deck or at A or B. The 1v5 bots and the benchmark use the same site locations as Practice.

**Dust II**, **Inferno**, **Ancient**, **Anubis**, **Overpass** and **Train** join the CS2 tab once their packs are built with `tools/cs2/build-cs-maps.sh` (see Prepared assets). Each one appears only after its pack is installed, and shares the Mirage armory, sounds and team models.

Rounds have no time limit. The app remembers your sensitivity, bindings, map, skins, loadouts, and export options across restarts. Portable builds share these preferences in `%APPDATA%\cs-sim\settings.sqlite` and import existing preferences on first use.

Open **Esc → Movement** to rebind movement, jump, crouch, both landing assists, and inspect. Click a binding, then press a key, click a mouse button, or scroll the wheel. An unassigned wheel direction still jumps. If you assign left click to an action, that action takes priority over firing.

**Esc → Mouse** has sensitivity, raw input, and light smoothing. In **Movement**, Realistic pixel surf lets you descend along a wall, and Creative holds your height once you catch the wall. Release the bind to fall normally. Enable **Allow jumping on pixel surfs** for a normal-height jump on a fresh press of your jump bind. Adjust **Jumpbug boost** to change the jumpbug launch speed. It defaults to 0.95? the normal jump impulse.

**Esc → Graphics → Render scale** changes the live rendering resolution. It defaults to 85%. Try 65% when the game is struggling to keep up.

Use **Esc → View and keys** to adjust viewmodel FOV and move the hands and weapon along X, Y, and Z. Choose **Save custom** to keep your setup and **Load custom** to recall it after trying another preset.

**Esc → General → Run benchmark** walks from your team's spawn toward the sites with five moving bots. Use the same map, team, resolution and graphics settings when comparing runs. After warmup, the client measures up to 150 metres of travel. It reports average FPS, 1% low FPS from the slowest 1% of frame times, the 95th percentile frame time and the slowest route segment. Finishing or pressing **Esc** returns you to the paused session. The button is available on bot maps while recording and route playback are idle.

The FPS overlay shows the last sampled second. **Esc → General → Save FPS CSV** saves frame timing, CPU render and simulation time, draw counts and the graphics renderer. Look for rows marked `benchmark` to separate the walk from ordinary gameplay.

On local CS maps, **Play as** selects the team. **Esc → View and keys → CS2 gloves** sets each side's hands: **Bare hands**, the side's default (**CT · Hardknuckle** or **T · Fingerless**), or **Hardknuckle (installed)**. The glove picker below the team selects lists all nine exported CS2 glove layers — Hardknuckle, Fingerless, Sport, Driver, Specialist, Hand Wrap, Motorcycle, Bloodhound and Broken Fang — with their 94 real paint kits plus the two authored defaults. Picking a kit binds its decoded colour and normal maps to the installed first-person layer and saves the choice; changing a team select clears the picker choice and returns control to that side. Without an installed layer the authored hands stay in use. The layers are installed with `node tools/cs2/install-glove-layers.mjs ["<maps-directory>"]`; `tools/cs2/install-gloves.mjs` remains the single-layer hardknuckle installer.

Press **B** to open the armory buy menu. Six sectors run clockwise from the top: **Pistols** (**1**), **Heavy** (**2**), **SMGs** (**3**), **Rifles** (**4**), **Knives** (**5**) and **Grenades** (**6**). Click a sector, or press its number while the menu is open, to fill the right-hand panel. The panel lists that sector's weapons as silhouettes and as price rows; click either to equip one, and the equipped weapon is marked. On CS2 maps every installed slot shows its real Counter-Strike 2 price, such as the AK-47 at **$2700** and the AWP at **$4750**, and knives read **$0** because you always carry one. The sandbox has no buy economy, so equipping never spends money. A model that is still loading shows **Loading…** and equips as soon as its map pack has read it.

Press **Skins** at the top of the armory to open the full-screen skin picker for the focused weapon. It lists **Stock** and the decoded CS2 paint kits for every gun slot (345 real finishes across all 34 guns in this build, using the CS2 finish names and descriptions; clicking one applies its real colour and normal texture to the weapon and returns to the authored paint on Default). Click a swatch to wear it; the picker stays open for browsing, and **Close** or **Esc** returns to the armory. Prepared skin picks are saved with your settings; a CS2 finish stays until the app closes. The picker reads the packaged `assets/finishes/manifest.json`; full-resolution colour and normal PNGs for the 345 extracted kits must be present beside it (they are local payload and git-ignored).

| Control | Action |
| --- | --- |
| WASD and mouse | Move and look |
| Space or mouse wheel | Jump. Hold Space with auto bunny hop enabled. |
| A or D plus mouse in the same direction | Air-strafe |
| Ctrl | Crouch. For a manual jumpbug, release Ctrl and tap jump just above the floor. |
| Q | Hold during descent to time a jumpbug. Rebind in settings. |
| Mouse 5 | Hold to slide with your current momentum and air-strafe input. Release to regain normal grounding and auto-hop. Rebind in settings. |
| V | Toggle noclip. Fly with WASD and the mouse, or use Space to rise and Ctrl to descend. Rebind in settings. |
| X | Hold to pixel surf while falling beside a wall with sideways momentum. Rebind in settings. |
| 1 and 2 | Equip your selected primary or sidearm |
| 3 | Equip your selected knife |
| E | Select the previous weapon |
| B | Open the armory buy menu (wheel, weapon list and skins) |
| Right mouse | Toggle a prepared scope. Snipers also have a second zoom level. |
| Left click and R | Fire or swing, and reload |
| Right click with a knife | Heavy attack. An action bound to right click takes priority. |
| F | Inspect the equipped weapon. Rebind in settings. |
| F9 | Start recording (stays active across rounds until you press **End game**) |
| Enter | Restart round (works anytime during a bot match without stopping recording) |
| Esc | Pause and open settings |

Shots move both the camera and the next shot's aim. Sustained fire climbs, and recoil settles after you release fire. New takes capture the adjusted view angles and world-space shot traces for playback. A gunshot trace continues briefly through weapon swaps.

The **CS:GO KZTimer** preset matches the GOKZ KZTimer mode at 128 tick: 6.5 ground acceleration, 100 air acceleration with the 30-unit air wish-speed cap, friction 5 and no stamina. Turning into a strafe on the ground builds a prestrafe toward 276 u/s, and a perfect bhop (a jump on the landing tick) leaves at no more than 380 u/s. Airborne speed is otherwise uncapped. **CS:GO Competitive** uses the Valve defaults: 5.5 acceleration, 12 air acceleration, friction 5.2, a takeoff limit of 1.1 times your weapon's run speed and ladders at 0.78 speed. Its air acceleration steps at 64 Hz, the rate of CS2 and Valve matchmaking, so an air strafe gains what it does there rather than the larger 128-tick amount. It has no stamina, so unlike in the game every bunny hop reaches the full 57 units. A jump that comes down onto the face of a stair riser lands on its tread and keeps its speed, standing in for the clip ramp a Source staircase carries.

Both presets use the CS:GO player: 72 units tall, 54 crouched, eyes at 64 and 46 units, 18-unit steps and an 80 u/s stop speed. A jump peaks at 57 units, and crouching in the air raises your feet 9 units, so jump-then-crouch reaches blocks about 9 units higher than a standing jump. One Source unit is one inch (2.54 cm), the scale CS map packs use, so speeds and heights match the maps exactly. The player is still 25 units wide rather than CS:GO's 32.

For combat takes in Practice, aim at a clear floor and open **Esc → Session → Place at crosshair**. Start recording to enable enemy fire. **Back to sandbox** resets your take and keeps the enemy positions for another attempt. **Esc → Viewmodel** has lateral and vertical bob, bob cycle length, and turn sway.

In Practice, open **Esc → Movement → Teammate Runboost** to place a teammate where you were aiming. Crouch-jump onto their head, then jump in place to let them stand. They run in the placement direction when you land back on them. Jump again to carry their speed. Reset the teammate from the same panel to retry.

In **Movement → Route Calculator**, set your starting pose and aim at a clear landing before pausing to mark the finish. Waypoints are optional. **Calculate** searches nearby movement paths. Use **F8** to start or stop the calculated route. **Record run** leaves the take recording after landing so you can finish the clip yourself. Press **End game** in the pause menu when done. Set the start while standing on a waiting teammate to calculate a runboost route.

## Prepared assets

The app loads the selected map's geometry, derives walkable collision and checks that the player can stand at spawn. Prepared maps can supply site locations for bot matches. **Upcoming maps** shows the default preparation order for standard 5v5 maps that still need a pack. Returning to the menu discovers newly prepared maps and moves them into the playable list.

Open **B**, choose **Knives** (**5**), then **Knife skins** to pick an installed knife or colorway. The app remembers the knife you carry between sessions and records knife changes in the take.

To prepare another CS2 map, export its world with Source 2 Viewer's CLI (`-f maps/<map>/world.vwrld_c --gltf_export_format glb --gltf_export_materials`). Decompile its entities (`maps/<map>/entities/default_ents.vents_c`) with `-d`, and dump its physics (`maps/<map>/world_physics.vmdl_c`) with `-b PHYS` to a text file. Then run, from the repository root:

```powershell
py -3 tools/cs2/bake-lightmap.py <map>.vpk <map> <entities.vents> <prepared>/baked-irradiance.png --s2v <Source2Viewer-CLI.exe> --work <scratch dir>
py -3 tools/cs2/bake-sky.py <game>/csgo <map>.vpk <entities.vents> <prepared>/sky-panorama.png --s2v <Source2Viewer-CLI.exe> --work <scratch dir>
py -3 tools/cs2/pack-cs-map.py <export>/maps/<map>/world.glb <prepared>/scene.glb --entities <entities.vents> --keep-lightmap-uv
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$env:USERPROFILE\Documents\cs-sim\maps" <map> <Name> <map>.vpk
py -3 tools/cs2/extract-physics-ladders.py <physics.txt> > <prepared>/physics-ladders.json
node tools/cs2/derive-ladders.mjs <map> local-<name> --physics <prepared>/physics-ladders.json --write <prepared>/traversal.json
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$env:USERPROFILE\Documents\cs-sim\maps" <map> <Name> <map>.vpk
```

To build several maps in one go, run `tools/cs2/build-cs-maps.sh <work dir> de_dust2:"Dust II" de_inferno:Inferno ...` from Git Bash. The work directory needs Source2Viewer-CLI in `source2viewer-cli/` and an anonymous DepotDownloader copy of the CS2 game files in `mirage-steam/` (app 730, depot 2347770). The script exports each map, downloads every `pak01` archive the export asks for (it stops when less than 8 GB of disk space is left), then bakes the lighting and sky, packs, installs and derives ladders. It runs from the work directory, so Source 2 Viewer's side output stays there. Logs go to `<work dir>/<map>-*.log`.

The packer hides entities a competitive round never shows (disabled brushes and `prop_dynamic` barriers such as Wingman 2v2 walls/doors and Retakes blockers, plus rotating doors), gives each merged fragment its own vertices, drops UV sets no material samples and exporter data the app does not read, stores normals as 8-bit values and fits the scene under 448 MiB. Ladders come from the physics mesh's ladder volumes and from pairs of ladder-model rails; each one is kept only if a simulated player can climb it to the floor above. `node tools/cs2/ladder-check.mjs <map> local-<name>` re-runs that climb on an installed pack, and `tools/cs2/ladder-descend-check.mjs` walks off each top and climbs down (`PRESET=csgo-standard` checks Competitive's 0.78 ladder speed). **Baked lighting.** CS2 lights world surfaces with a baked lightmap (sky and bounce light) plus the live sun, darkened by a baked sun shadow. `bake-lightmap.py` turns the map's `irradiance` and `direct_light_shadows` lightmaps into a 4096 layer (sky light relative to the sun's brightness in RGB, the sun shadow in alpha), and `--keep-lightmap-uv` keeps the matching atlas coordinates on lightmapped surfaces (Source 2 Viewer writes them as the last UV set, which is `TEXCOORD_2` on surfaces with a second texture mapping; the packer stores them as `TEXCOORD_1`). With `--layers <dir>` it also writes the CS2-fidelity layers: the sun shadow at the atlas's native size in its own 8-bit file (`baked-sun-shadow.png`, the channel `bakedshadowindex` names, gutters filled by masked dilation) and the irradiance as RGBM (`baked-irradiance-rgbm.png`); pass `-` as the output to skip the older combined layer. `tools/cs2/install-baked-lighting.py <pack dir> <layers dir>` adds them to an installed pack as new files under `source-baked-lighting/` with a `baked-lighting.json` descriptor bound to the pack's scene, and never touches existing files. The app uses them when present (filtering the shadow with a 4-tap B-spline on 8192 atlases, a single bilinear tap otherwise) and falls back to the combined layer when they are not. Props keep the sun and sky fill, as light probes light them in CS2. **Sky.** `bake-sky.py` turns the panorama named by the map's `env_sky` into a 2048×1024 sky layer, turned by the entity's yaw and scaled by its brightness; below the horizon, which CS2 covers with 3D skybox scenery, it fades to the horizon haze. Distant geometry fogs toward that haze, and the editor's looks dim and fog the sky. Maps whose sky only lights the scene (Ancient) keep a gradient sky. Water, glass and sealing surfaces, which export as blank white materials, are shaded from their CS2 parameters in the app. **Not matched yet:** `csgo_environment_blend` surfaces (much of Inferno, Ancient, Overpass and Train) show only their first layer, and `csgo_environment` texture tints and colour correction are not applied. In CS2 the second layer's weight is `TEXCOORD4.x` (`saturate(x * 1.1 - 0.05)`) shaped by both layers' height maps (red channel), and each layer's `g_vTextureColorTint` applies only where its height map's green channel (the tint mask, after `g_fTintMaskContrast`/`Brightness`) allows; matching them needs the height maps packed beside the colour textures (Source 2 Viewer's `Renderer/Shaders/csgo/csgo_environment_blend.frag.slang` is the reference). The installer links the CS2 armory, sounds and team models from the Mirage pack and adds the lighting layer when it exists. The second install pins the derived ladders to the scene. Register the map in `src/prepared-catalog.cjs` with `external: true`. For a hand-built pack whose manifest carries more than the installer writes (Mirage's collision, entities and breakable vents), pack and bake as above and run `py -3 tools/cs2/replace-cs-scene.py <pack dir> <prepared>` instead of the installer: it swaps the scene, adds the lighting layer, re-pins the sites, ladders and props to the new scene and keeps the previous manifest and scene as `*.before-baked-lighting`.

### Prepared CS2 weapons

The five weapon helpers fill armory slots 46-73 (the five extra pistols, Dual Berettas and every remaining rifle, sniper, SMG, shotgun and heavy) from the game's own viewmodels. Source 2 Viewer's CLI exports each `weapons/models/<weapon>/*.vmdl_c` with `--gltf_export_format glb --gltf_export_materials` into the export directory. The helpers take these locations separately:

- Depot directory: `build/counter-strike-export/weapon-depot2`, holding `game/csgo` from app 730, depot 2347770.
- CLI: `build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe`. Run it from that folder, because it writes `exceptions.txt` into its working directory, where `resolve-export-chunks.mjs` reads it by default.
- Export directory: `build/counter-strike-export/weapon-export-raw`, laid out as `weapons/models/<weapon>/weapon_*.glb` after export.
- Packs directory: `%USERPROFILE%\Documents\cs-sim\maps`, where the installed `de_*` packs live.

Run the helpers from the repository root. When the exporter stops on a shared archive outside the weapon chunk list, `tools/cs2/resolve-export-chunks.mjs` downloads exactly the archives named in `exceptions.txt`. It appends each missing `pak01_###.vpk` to the chunk file list, runs DepotDownloader (app 730, depot 2347770) into the depot directory, clears the handled exceptions and repeats. It exits non-zero when a named archive is already in the file list or DepotDownloader fails:

```powershell
node tools/cs2/resolve-export-chunks.mjs --depot build/counter-strike-export/weapon-depot2 --filelist build/counter-strike-export/weapon-base-chunks-padded.txt --exceptions build/counter-strike-export/source2viewer-cli/exceptions.txt --downloader build/counter-strike-export/depot-downloader/DepotDownloader.exe
```

Only `--depot` and `--filelist` are required; the other two paths are the defaults, and `--rounds` (default 30) caps the retries.

`tools/cs2/prepare-weapon-armory.py` is the end-to-end step. It packs the whole slot table from `build/counter-strike-export/weapon-export-raw/weapons/models/<weapon>/weapon_*.glb` into `build/counter-strike-export/weapon-stage/slot-<n>.glb` with `pack-held-model.py`, reusing a staged model that is newer than its export. Add `--pov` to build each first-person viewmodel with `assemble-weapon-pov.py`, using `slot-0-pov.glb` for long guns and `slot-32-pov.glb` for the pistols, and `--templates <pack>` to take those rigs from a pack other than Mirage. `--only 51,52` limits the slots, `--max-texture` defaults to 4096 for the held models, and the export, stage and template paths below are their defaults. Add `--install` to install every packed slot with `install-weapon.py` into each installed `de_*` pack:

```powershell
py -3 tools/cs2/prepare-weapon-armory.py --export build/counter-strike-export/weapon-export-raw --stage build/counter-strike-export/weapon-stage --pov --templates "$env:USERPROFILE\Documents\cs-sim\maps\de_mirage\source-armory" --install
```

For one model, `pack-held-model.py` keeps the HD body and drops the legacy one when the export has both (`--keep-legacy` keeps both), drops texture slots and images the surviving meshes never sample, downsamples the embedded PNGs to `--max-texture` (1024 by default), wraps the scene in a `HeldModel` node at the grip and adds the `Muzzle` node the app reads. The muzzle defaults to the front of the barrel measured from the mesh; `--grip x,y,z` and `--muzzle x,y,z` override either point, and `--no-muzzle` is for melee models. It refuses to write a model at the app's 64 MiB gate.

```powershell
py -3 tools/cs2/pack-held-model.py build/counter-strike-export/weapon-export-raw/weapons/models/m4a4/weapon_rif_m4a4.glb build/counter-strike-export/weapon-stage/slot-51.glb --max-texture 4096
```

`assemble-weapon-pov.py` swaps a packed model into an installed CS2 first-person rig. It hides the template's `Weapon_*` meshes without removing nodes, merges the held model under the `wpn` socket (or `--socket`), moves the muzzle to the weapon bone and retargets the `Weapon_*` animation channels to the merged bones of the same name, so the rig's draw, fire and reload clips drive the new weapon. The template must be a first-person rig from an installed pack, and the output is held to the same 64 MiB gate.

```powershell
py -3 tools/cs2/assemble-weapon-pov.py --slot 51 --held build/counter-strike-export/weapon-stage/slot-51.glb --template "$env:USERPROFILE\Documents\cs-sim\maps\de_mirage\source-armory\slot-0-pov.glb" --out build/counter-strike-export/weapon-stage/slot-51-pov.glb
```

`install-weapon.py` copies `slot-<n>.glb` and, with `--pov`, `slot-<n>-pov.glb` into `source-armory/` in every installed `de_*` pack and replaces that slot's `armory[]` entry with the SHA-256 of the installed bytes, keeping the list sorted and every other entry untouched. The first install of a slot into a pack saves `map-manifest.before-armory-<slot>.json` beside its manifest. `--maps-dir` defaults to `%USERPROFILE%\Documents\cs-sim\maps`, `--only de_mirage,de_nuke` limits the packs, and `--first-person-offset x,y,z` adds the viewmodel offset to the entry.

```powershell
py -3 tools/cs2/install-weapon.py --slot 51 --name "M4A4" --model build/counter-strike-export/weapon-stage/slot-51.glb --pov build/counter-strike-export/weapon-stage/slot-51-pov.glb --maps-dir "$env:USERPROFILE\Documents\cs-sim\maps"
```

### CS2 animation, audio and glove parity

All nine installed `de_*` packs carry the same 62-slot armory: the six original guns, the 28 packed CS2 guns (slots 46-73) and the 17 CS2 knives (slots 74-90). Every one of the 62 slots has a hash-pinned first-person rig with the full clip contract (`idle`, `equip`, `fire`, `reload`, `inspect` for guns; `idle`, `equip`, `fire`, `secondary`, `inspect` for knives; `idle`, `equip`, `fire`, `inspect` for grenades). Slots 46-90 now play CS2's viewmodel clips instead of the original template rigs: `tools/cs2/swap-pov-clips.py --profile gun` rebuilds the 28 gun viewmodels from each weapon's decoded clips (`idle`, `draw`, `shoot1`, `reload`, `lookat01`; M4A1-S shares the M4A4 set, and G3SG1, M249 and Dual Berettas fall back to a same-weapon stem for one clip each) while keeping the held model's merged `Muzzle` at the true barrel position, and `--profile knife` does the same for the 17 knives. The game's own audio is installed per pack as `armoryAudio` (431 clip entries, 419 unique WAV files, covering every slot's fire, equip, reload, zoom, swing, hit and stab actions), and the seven exported glove layers (`glove-sporty`, `glove-driver`, `glove-specialist`, `glove-handwrap`, `glove-motorcycle`, `glove-bloodhound`, `glove-brokenfang`) sit beside `ct-hands.glb` under `source-teams/`.

Audit the installed packs with `node build/weapon-animation-parity-check.mjs --all --fail-on-issues` (animation/POV contract and hashes), `python build/armory_audit.py` (every armory hash pin) and `python tools/cs2/audit-weapon-audio-parity.py` (audio coverage and content hashes). `node build/weapon-animation-live-check.mjs --slots 0,46,51,71,12,74,37` drives the live Electron practice session and records clip, muzzle-flash and audio evidence per slot.

### CS2 knives

The 17 knives in slots 74-90 use their own end-to-end helper, `tools/cs2/prepare-knife-armory.py`. It reads `weapons/models/knife/knife_<name>/weapon_knife_<name>.glb` from the export directory and packs a held model with `pack-held-model.py`: a CS2 knife ships a single `body_legacy` mesh, so the legacy body is kept, no `Muzzle` is written, and `--max-texture` defaults to 4096. `--pov` first builds each template-swapped first-person model from the installed Karambit rig, `de_mirage/source-armory/slot-12-pov.glb`; the installed POVs are then rebuilt with `tools/cs2/swap-pov-clips.py --profile knife` so each knife's `idle`, `equip`, `fire`, `secondary` and `inspect` clips come from its own decoded CS2 viewmodel set (Navaja uses its documented `heavy_backstab_navaja` clip for `secondary`). `--install` writes every packed knife into all installed `de_*` packs through `install-weapon.py`, and `--only 74,75` limits the slots:

```powershell
py -3 tools/cs2/prepare-knife-armory.py --pov --install
```

For one knife, `assemble-knife-pov.py` performs the melee template swap. It hides the template knife without deleting it, renames the hidden `Weapon_*` subtree to `Template_*` so the clips cannot bind to the old knife, merges the packed knife under the rig's `wpn` socket and keeps the template's clips. The template must carry `idle` and `equip` plus `fire` or `secondary`; `--socket` changes the weapon socket, `--prefix` the merged bone prefix, and `--report` writes the channel and triangle counts. The installed knives then use their own CS2 clip sets through `swap-pov-clips.py --profile knife`. A knife that ships no `weapon_offset` bone gets an identity offset node under its root, so a rig's offset channel still swings the whole blade:

```powershell
py -3 tools/cs2/assemble-knife-pov.py --slot 74 --held build/counter-strike-export/weapon-stage/slot-74.glb --template "$env:USERPROFILE\Documents\cs-sim\maps\de_mirage\source-armory\slot-12-pov.glb" --out build/counter-strike-export/weapon-stage/slot-74-pov.glb
```

`pack-knife-model.py` is the lower-level packer for the knife roster. It takes the grip from the export's `weapon` bone, keeps the legacy body, writes no `Muzzle`, checks the `HeldModel` wrapper and the embedded PNGs, and refuses a model at the app's 64 MiB gate. It packs every requested slot even when a staged file already exists, so a rerun is deterministic:

```powershell
py -3 tools/cs2/pack-knife-model.py --only 74,90
```

Both helpers read fixed, append-only tables. To add a gun, append its slot, display name and export folder to `WEAPONS` in `prepare-weapon-armory.py`, and the same slot with its magazine, damage, fire rate, run speed and category to `cs2Roster` in `src/prepared-catalog.cjs`. To add a knife, add it to `KNIVES` in both `prepare-knife-armory.py` and `pack-knife-model.py` and to `cs2Roster`. The loader accepts only slots named there, and saved takes and installed manifests refer to slots by number, so append the next free slot and never renumber an installed one.

### CS2 gloves

Counter-Terrorist hands use the embedded fingerless gloves until a hardknuckle layer is installed. `tools/cs2/install-gloves.mjs` takes the exported `glove_hardknuckle.glb` and a maps directory, embeds the PNGs that sit beside the GLB, drops the worldmodel mesh and writes `source-teams/ct-hands.glb` plus a `ct-hands.json` sidecar holding its file name and SHA-256 into every installed `de_*` pack that already has `source-teams/ct.glb`. It does not edit `map-manifest.json`:

```powershell
node tools/cs2/install-gloves.mjs <glove_hardknuckle.glb> "$env:USERPROFILE\Documents\cs-sim\maps"
```

The app binds that layer to the Counter-Terrorist default hands, and the **Hardknuckle (installed)** setting can bind it for either side; the Terrorist default remains the embedded fingerless set. Without the layer both teams keep the hands authored into their models. The installer accepts only the hardknuckle viewmodel mesh, and it writes with exclusive create: to change an installed layer, delete `source-teams/ct-hands.glb` and `ct-hands.json` from each pack first.

## Edit clips

Press **End game** in the pause menu to finish recording and open the take in the editor (or use **Load take**). Everything below is saved inside the take, so **Save take** keeps your camera path and look for next time. Leaving the editor never loses work: every take you review is kept with its latest edit under **Recent** in the **Take library** (a new recording straight away, a take opened from a file once you change it, and a change made just before you leave or close the app). The newest 12 stay there; **Save take** keeps one for good.

**Camera.** The outliner has two cameras: **First person** (**1**) and **Free cam** (**2**). Follow, Wide and the camera path are options of the **Camera** page (the **View** strip), and **3** to **5** still pick them. Any fly key (WASD, Space, Ctrl) or a right-mouse press starts the free cam at once, wherever the view is. The timeline's tracks are optional too: the **Tracks** button on the ruler (or **View**) shows or hides Highlights, Kills and Camera path.

| Control | Free cam |
| --- | --- |
| Hold right mouse and drag | Look around (the cursor stays in the window) |
| WASD | Fly |
| E or Space / Q or Ctrl | Up / down |
| Shift / Alt | Fly faster / slower (hold) |
| - / = | Fly slower / faster (step) |
| Mouse wheel | Zoom (field of view) |
| Mouse wheel while dragging | Change fly speed |
| Z / C, R | Roll left / roll right, reset the roll |
| Middle mouse | Add a camera key at the playhead |

To build a camera path, scrub to a moment, frame the shot in free cam and press **K** (or **Add key**, or a middle click). Repeat at other moments, then press **5** to play the path. Every key shows at once: a toast on the picture, a row under **Camera keys** in the outliner (click it to jump there, **×** deletes it), a diamond on the **Camera path** track, and in free cam the path is drawn into the map (a yellow curve, a dot at every key and a stroke showing where each key looks; renders never include it). **Delete** removes the key at the playhead, and **,** / **.** jump between keys. Drag a key's diamond along the timeline to retime it; it stops short of its neighbours. **Ctrl+Z** undoes camera and look changes (including **Clear**) and **Ctrl+Shift+Z** or **Ctrl+Y** redoes them. The **Camera** page also sets handheld shake, field of view and fly speed. Flying while a path plays switches back to free cam at that spot.

**Marks.** **[** and **]** jump between highlights and kills (kills show on the timeline as white marks, with a ring for a headshot); **Mark kills** or **M** sets the in and out marks from 2 s before the first kill to just after the last.

**Look.** Pick a preset (**Night**, **Dusk**, **Overcast**, **Rainstorm**, **Snowfall**, **Heavy fog**, **Cinematic**, **Vivid**, **CS:GO classic**, **Noir**) or set sun, ambient, sky, exposure, fog and its colour, **Rain** and **Snow** (they fall on the take's clock, so slow motion slows them, and they stay out from under roofs), the sun colour and the ambient colour (it tints the baked sky and bounce light, so **Night** reads as blue moonlight on the CS maps), and a grade: saturation, contrast, temperature, tint, vignette, grain, sharpen, bloom, chromatic aberration and letterbox bars. **Depth of field** blurs what is nearer or farther than **Focus** (in meters; **Auto** focuses on the centre of the frame, so first person focuses where you aim and a camera aimed at the player keeps them sharp). The weapon stays sharp. Depth of field and the camera **Motion blur** cannot share a frame: while Motion blur is above zero the depth of field waits, and with it at zero the depth of field is back (frame blending replaces the camera motion blur in a render). Double-click a slider to reset it. The look shows in the editor, in still frames and in rendered video; gameplay keeps the map's normal lighting.

**Playback.** Space plays and pauses, ←/→ step one tick (Shift: one second), Home/End jump to the marks, **[** / **]** jump to the previous or next highlight (bhop, jumpbug, edgebug), **I** / **O** set the in and out marks and **L** loops the marked range. The panel buttons on the top bar hide the outliner, timeline and properties; the window's own full screen button does the rest. Rates go from 0.1x to 2x.

**Export.** **Render video** writes the marked range straight to disk, so long clips do not have to fit in memory (up to 15 minutes). **Preset** sets every export control at once: YouTube 1080p60, Shorts / TikTok 9:16, Frag movie (16-sample frame blending with short fades), Cinematic 24 fps (21:9), Discord (720p60 under 10 MB) or 4K60. Change any control and it shows Custom. Choose 720p to 4K, aspect ratio (16:9, 21:9, 4:3, 1:1, 4:5 or 9:16 for shorts; a guide shows the crop), 24 to 240 FPS, quality (standard, high or max bitrate, or **Fit 10 MB** / **Fit 50 MB**, which works the bitrate out from the clip's length and sound so the file fits a Discord upload; the summary under the export settings says whether the marked range fits) and slow motion down to 0.1x. You can add a speed counter, a key overlay (W A S D, jump and duck, recorded with every new take), your crosshair from the HUD settings (first person only, hidden while scoped) and a Counter-Strike 2 **kill feed** for the take's kills (the game's own death notice: weapon icon, headshot, no-scope and in-air marks, your name from the HUD settings in the red-outlined row, random player names for everyone else), hide the weapon in first person and turn on **Show bots through walls in replay**. Both overlays also show over the editor viewport. **Game sound in the video** adds the take's weapon sounds (shots, reloads, equips and scope) as an AAC track; they keep their pitch in slow motion. Review playback plays the same sounds. **Frame blending** renders 4 to 32 moments inside every frame and averages them: the smooth motion blur of CS edits (it replaces the camera motion blur in that render, and render time grows with the sample count). **Shutter** sets how much of each frame the blend covers: 360° is the smoothest, 180° is crisper. **Fade in** and **Fade out** (up to 2 s) fade the picture and the game sound from and to black. **Caption** burns one line of text (a title, your name or a handle) into the video, in a corner, the center or at the bottom, for the whole clip or only its first or last 3 seconds; the viewport previews it. **Music** puts a song under the video (MP3, WAV, OGG, FLAC or M4A): **Song starts at** picks how many seconds into the song the clip begins, and review playback plays the song in step so you can line a drop up with a kill. The song's waveform is drawn on the timeline between the marks, where it will play in the video (slow motion packs more of the song into each second of the take), next to the kill marks. Slow motion changes the picture, never the song. **Music volume** and **Game volume** balance the two, and loud peaks are softened instead of clipping; untick **Game sound in the video** to keep only the song. The song is chosen again each time the app starts. **Render each kill** renders one video per kill in the take, from 2 s before it to just after (kills close together, like a double kill, share a clip), with the export settings, and saves them all to Videos › cs-sim without asking; Cancel stops the batch and keeps the clips already finished. **Save frame (PNG)** saves the current frame with the look applied. Tick **Save to Videos › cs-sim without asking** to skip the Save dialog (files are named after the take and never overwrite), and **Show in folder** opens the last file you saved. The progress bar shows the time left.

## Save takes

- **Save take** writes the full versioned `.json` take, including movement, weapon events, zoom, and bot state. **Load take** reopens a saved take. **Review clip** opens playback, trimming, and video export. Playback has its own **Motion blur** slider; the same value is applied when rendering the video.
- **Render video** (see Edit clips) saves MP4 when H.264 encoding is available and WebM otherwise.

## Develop

After `npm run build`, run `node tools/smoke/benchmark.mjs Mirage practice`, `node tools/smoke/benchmark.mjs Nuke match` or `node tools/smoke/benchmark.mjs Vertigo practice` to test warmup cancellation, completion and return to the original mode with installed maps. The hidden GPU window uses an isolated profile. It writes the summary and per-segment timings to `build/benchmark-<map>-<mode>/result.json`.

Run `node tools/smoke/vertigo-play.mjs` to check both spawn decks, the ladder landing, site clearance and five moving bots against the installed Vertigo collision mesh. Run `node tools/smoke/map-smoke.mjs build/vertigo-review local-vertigo` to save pictures of the map.

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
npm test
npm run package:win
```
