# cs-sim

An offline Windows sandbox for recording Source-style movement takes and turning them into clips. Play in practice or bot elimination, then film the take in the built-in editor with a free camera, keyframed camera paths and scene looks (night, dusk, fog, colour grades), and render it straight to an MP4.

cs-sim is an unofficial fan project. It reads your local map and weapon packs and operates offline. Competitive ground acceleration and grenade flight physics are adapted from [cs2.c](https://github.com/Infatoshi/cs2.c/tree/f871e709705d9fcb00e20cd5d5b0d9c443504396) under the MIT license.

## Play and record

Double-click `launch.bat` in the project folder. It builds and runs the current source when the project tools are installed (`npm install`), and otherwise opens the packaged Windows release. It looks for maps in `Documents\cs-sim\maps\<codename>\map-manifest.json`. Older takes can still open when their map pack is installed.

To start straight in a take, run `node_modules\electron\dist\electron.exe . --open-take=<file> --at=<seconds> --camera=free` (`--at` and `--camera=pov|free` can be left out).

### Choose a map

The lobby lists every installed map with its picture, in groups: Active duty, CS2, CS:GO, Arms race, Hostage, KZ and surf, and Other. Arms race and Hostage hold the maps of both games; a CS:GO map carries a CS:GO mark. Your favourites (the star on a tile) and the last four maps you played come first. Type anywhere to search by name, codename or what the tile says (`dust`, `de_cache`, `wingman`), use the arrow keys to move, press Enter to pick a map and Enter again, or double-click, to play it; Escape clears the search. **Not installed** also lists the maps without a pack; picking one shows the folder its pack belongs in. **Check again** in that message finds a pack you just added. While a map loads, the screen shows its picture, the current step and how much has been read. If a map cannot start, the lobby says why and offers **Try again**, **Open maps folder** or **Check again** where they help.

Beside the maps you choose the mode (**Practice** or **1v5 Bots**), the side with **Play as**, the site the enemies hold, the round (**Full buy** or **Pistol round**) and the movement. Practice starts at your team's spawn, or at a start point you pick under **Session**. The bots use the opposing team's models and spawns. A CS map opens with your starting weapons, and the rest of the armory loads in the background. All Counter-Strike maps share one armory with the same weapons, sounds and team models.

Rounds have no time limit. The app remembers your sensitivity, bindings, map, skins, loadouts, and export options across restarts. Portable builds share these preferences in `%APPDATA%\cs-sim\settings.sqlite` and import existing preferences on first use.

### Counter-Strike maps

- **Ladders** move like CS:GO's: walk into one to climb, look up or down to steer the climb, strafe to slide along it at full speed (looking about 45 degrees off it with W and a strafe key climbs about 1.4 times faster), back off it while standing on the floor to walk away, and jump to push straight off at 270 u/s. Climbing past the top hops you up onto the floor behind it. A ladder without a floor behind its top holds you a little longer, so a late flick, strafe or jump still leaves with its speed. Walking out over the top of a ladder catches it so you can climb down.
- **Breakables.** On Mirage, shoot or knife either vent cover to open the passage. On CS:GO maps, vent covers, windows, shutters and other props that break in the game break here too, with the game's health, material and break sounds. Bullets, knives, grenades and HE blasts damage them. They come back every round, and takes record and replay them. Bots do not plan routes through them. Nuke's rotating doors are open, and its breakable panes and skylights can be shot through.
- **Sites and bots.** The packs carry the map's own bomb sites, hostage areas, buy zones, spawns and place names, which the bots, the radar and the place name use. On maps without bomb sites the bots go for the hostage areas or the middle of the map. On Vertigo, Practice can start on either spawn deck or at A or B.
- **Light on CS:GO maps.** The weapon, hands and bots are lit by the light where they stand: the map's own ambient cubes plus its lamps. The weapon is in the sun only where the world's shadow says so. CS:GO maps are darker than their CS2 versions, because the original game's light is. The picture brightens in dark rooms and darkens in the sun as your eyes adapt, within the limits each map sets, as in the game. The same moment of a take is always equally bright, whether you play it, scrub to it or export it. Takes recorded before 2026-12-22 keep the fixed brightness they were made with. CS2 maps keep one exposure each.

### Guns

On Counter-Strike maps the guns use the numbers from CS2's own weapon file: damage by body part, armour, range falloff, fire rate, inaccuracy and recovery, scope zoom and run speed. Right click scopes, stabs, switches the Glock-18 and FAMAS to bursts, takes the silencer off the USP-S and M4A1-S, or fans the R8.

**Esc → Practice → Shooting** has:

- **Shot accuracy.** **Every shot on the crosshair** (the default) sends every shot of every gun where the crosshair points, also spraying, moving and jumping; recoil still moves the camera and shotgun pellets keep their pattern. **First standing shot exact** does so only for the first shot while standing. **As in the game** has CS2's spread and recoil.
- The AWP kills with any hit, whichever choice is on; that is a rule of this sandbox.
- **Shooting through walls**: every wall, or by material as in CS2.
- **Scope sensitivity ratio**, and **Getting shot slows you down** (off by default).

**Targets** on the same page has the enemies' armour (off, Kevlar, or Kevlar + Helmet), and **Aim assist** its strength, field of view and target. **V** switches the aim assist.

Shots move both the camera and the next shot's aim, and recoil settles after you release fire. New takes capture the adjusted view angles and world-space shot traces for playback. A gunshot trace continues briefly through weapon swaps. The CS scope's crosshair blur spreads as far as the sniper's real error reaches at the current zoom, so it smears wide when running, jumping or at the second zoom, and settles back over about 0.2 s.

Bullets leave the CS2 mark of the surface they hit, with its chunks, dust, splinters or sparks, and cracks in glass. Tracers travel at the speed and frequency of each weapon, hot barrels smoke, and casings land on the floor. Marks and blood on walls stay 45 seconds, in play and in review alike.

### Grenades

Hold a mouse button to pull the pin and let go to throw. The left button throws at full strength, the right button lobs, and both together throw at medium strength. Your running speed carries over, as in CS2.

- **HE** goes off after 1.6 s. It hurts less with distance, behind cover and through a vest, and blows a hole in smoke for a moment.
- **Flashbang** blinds by distance and by where you look. Blinded bots stop aiming and spray or hide.
- **Smoke** fills the space it lands in, lasts 18 s and hides players from bots and from the radar. Bullets and explosions open holes in it, and it puts out fire. A smoke you throw kills an enemy bot it touches in flight; that is a rule of this sandbox.
- **Molotov** burns for 7 s and **incendiary** for 5.5 s, on the floor they reach.
- **Decoy** plays your gun for 15 s and shows as a player on the radar.

In Practice the path of the grenade in your hand is shown while the pin is pulled, and rings mark where your grenades landed. Press **J** to throw the last one again from where you threw it. The path is not drawn while recording. **Esc → Practice → Grenades** changes when the path shows and lets enemies throw grenades in matches (off by default). Everything grenades do is recorded in takes and looks the same in review and export, at any speed. Takes made before this show no grenade effects.

### Controls

| Control | Action |
| --- | --- |
| WASD and mouse | Move and look |
| Space or mouse wheel | Jump. Hold Space with auto bunny hop enabled. |
| A or D plus mouse in the same direction | Air-strafe |
| Ctrl | Crouch. For a manual jumpbug, release Ctrl and tap jump just above the floor. |
| Left Shift | Walk |
| Middle mouse | Hold during descent to time a jumpbug. |
| Mouse 5 | Hold to slide with your current momentum and air-strafe input. Release to regain normal grounding and auto-hop. |
| Mouse 4 | Hold to pixel surf while falling beside a wall with sideways momentum. |
| Left Alt | Edgejump |
| Z | Toggle noclip. Fly with WASD and the mouse, or use Space to rise and Ctrl to descend. |
| V | Toggle the aim assist |
| 1, 2 and 3 | Equip your selected primary, sidearm or melee weapon |
| 4 | Next grenade |
| Q | Previous weapon |
| E | Select the previous weapon |
| B | Open the buy menu: category tabs (1-6), one weapon list and the selected weapon's finishes; arrow keys browse, Enter chooses |
| Left click and R | Fire or swing, and reload |
| Right mouse | Scope or the weapon's second action. Snipers have a second zoom level. |
| Right click with melee equipped | Heavy attack |
| F | Inspect the equipped weapon |
| J | Throw the last grenade again (Practice) |
| Tab | Hold for the scoreboard. While a finished recording waits, Tab opens it and Backspace discards it. |
| H | Next HUD style |
| C, T, U | Save a checkpoint, go back to it, undo that. **[** and **]** step through them, **G** takes you where you aim. |
| Y | Runboost teammate: run again |
| F6 / F7 / F8 | Record a route, play it, run the calculated route |
| F9 | Start recording (stays active across rounds until you press **End game**). Shift+F9 throws the recording away. |
| F10 | Save the last 15 seconds as a take |
| Enter | Restart round (works anytime during a bot match without stopping recording) |
| ~ | Console |
| Esc | Pause and open settings |

On movement maps **1** to **7** are the checkpoint keys instead: save, go back, previous, next, undo, pause and restart.

Open **Esc → Mouse and keys** to rebind movement, jump, crouch, walk, the jump assists, noclip and inspect. Click a binding, then press a key, click a mouse button, or scroll the wheel. An unassigned wheel direction still jumps. If you assign left click to an action, that action takes priority over firing. The same page has sensitivity, raw input, light smoothing and the mouse speed limiter (MSL).

The console lists its commands with `help`. `pause` works on movement maps only.

### Movement

**Esc → Movement** picks the physics: CS:GO KZ, CS:GO Comp, Bhop, CS:S or Surf.

The **CS:GO KZTimer** preset matches the GOKZ KZTimer mode at 128 tick: 6.5 ground acceleration, 100 air acceleration with the 30-unit air wish-speed cap, friction 5 and no stamina. Turning into a strafe on the ground builds a prestrafe toward 276 u/s, and a perfect bhop (a jump on the landing tick) leaves at no more than 380 u/s. Airborne speed is otherwise uncapped. **CS:GO Competitive** uses the Valve defaults: 5.5 acceleration, 12 air acceleration, friction 5.2, a takeoff limit of 1.1 times your weapon's run speed and ladders at 0.78 speed. Its air acceleration steps at 64 Hz, the rate of CS2 and Valve matchmaking, so an air strafe gains what it does there rather than the larger 128-tick amount. It has no stamina, so unlike in the game every bunny hop reaches the full 57 units. A jump that comes down onto the face of a stair riser lands on its tread and keeps its speed, standing in for the clip ramp a Source staircase carries.

Both presets use the CS:GO player: 72 units tall, 54 crouched, eyes at 64 and 46 units, 18-unit steps and an 80 u/s stop speed. A jump peaks at 57 units, and crouching in the air raises your feet 9 units, so jump-then-crouch reaches blocks about 9 units higher than a standing jump. One Source unit is one inch (2.54 cm), the scale CS map packs use, so speeds and heights match the maps exactly. The player is still 25 units wide rather than CS:GO's 32.

**Auto bhop** is on the same page. Realistic pixel surf lets you descend along a wall, and Creative holds your height once you catch the wall. Release the bind to fall normally. Enable **Allow jumping on pixel surfs** for a normal-height jump on a fresh press of your jump bind. Adjust **Jumpbug boost** to change the jumpbug launch speed. It defaults to 0.95× the normal jump impulse. **Esc → Practice → Jump stats** reports your jumps and keeps your best of each kind per movement mode.

**Teammate.** In Practice, open **Esc → Routes → Teammate runboost** and press **Place under me**: the teammate appears where you stand, with you on their head. Jump in place to let them stand. They run in the placement direction when you land back on them. Jump again to carry their speed. Reset the teammate from the same panel to retry.

**Route calculator.** On the same page, set your starting pose and aim at a clear landing before pausing to mark the finish. Waypoints are optional. **Calculate** searches nearby movement paths. Use **F8** to start or stop the calculated route. **Record run** leaves the take recording after landing so you can finish the clip yourself. Press **End game** in the pause menu when done. Set the start while standing on a waiting teammate to calculate a runboost route.

### Record a take

**F9** starts recording and **End game** in the pause menu finishes it. **F10** saves the last 15 seconds without a recording; the clip starts over after a reset, teleport, map change or saved clip, and **Keep the last 15 seconds** on the **Session** page turns it off. For combat takes in Practice, aim at a clear floor and use **Esc → Practice → Targets → Place at crosshair**. Start recording to enable enemy fire. **Back to sandbox** resets your take and keeps the enemy positions for another attempt.

Recordings longer than about 25 minutes are split: each full part goes to Recent takes and recording carries on. If the page or the GPU crashes, the app reloads it and writes the event to `crash.log` in its data folder; a GPU reset keeps the recording in progress and the editor autosave.

### Screen, crosshair and viewmodel

**Esc → Crosshair and HUD** chooses the HUD (CS:GO, Indicators or Clean; **H** steps through them), the radar, the hold indicators, speed and jump readouts, and the crosshair. Paste a CS2 or `CSGO-` share code, or copy yours in either format; the console command `crosshair <code>` does the same. **Enemies on radar** is When spotted (CS2), When spotted but always in Practice (the default), or Always. Maps with two floors switch to the lower picture. The money you start Practice with is the **Money** value on this page.

**Esc → Viewmodel** has the field of view, the position along X, Y and Z, lateral and vertical bob, bob cycle length, lowering while running and look sway (0 to 4; 1 is about CS:GO's viewmodel lag, and the gun trails behind the turn). Choose **Save custom** to keep your setup and **Load custom** to recall it after trying another preset. The AWP can be the CS2 model, the CS:GO one or your own GLB.

**CS2 gloves** on that page sets each side's hands: **Bare hands**, the side's default (**CT · Hardknuckle** or **T · Fingerless**), or **Hardknuckle (installed)**. The glove picker below lists all nine exported CS2 glove layers — Hardknuckle, Fingerless, Sport, Driver, Specialist, Hand Wraps, Moto, Bloodhound and Broken Fang — with their 94 real paint kits plus the two authored defaults. Picking a kit binds its decoded colour and normal maps to the installed first-person layer and saves the choice; changing a team select clears the picker choice and returns control to that side. Without an installed layer the authored hands stay in use. The seven paint layers are installed with `node tools/cs2/install-glove-layers.mjs [<maps-directory>]`; `tools/cs2/install-gloves.mjs` remains the single-layer hardknuckle installer.

### Video, sound and performance

These are on **Esc → Video and audio**.

- **Render scale** sets how much of the screen's resolution the game draws (100% by default; the presets follow FSR's names: Ultra Quality 77%, Quality 67%, Balanced 59%, Performance 50%, Ultra Performance 33%). **Upscaling** decides how a smaller frame is rebuilt to full size, inside the engine: **Off** stretches it, **FSR 1** rebuilds edges from one frame (AMD's edge-adaptive upscaler with contrast-adaptive sharpening), and **Temporal** jitters the camera by a fraction of a pixel every frame and gathers the detail of several frames, like FSR 2 or DLSS; at 100% Temporal is anti-aliasing only. **Upscale sharpness** sets the sharpening after it. The editor and the viewport use the same setting; renders draw at their own size.
- **Anti-aliasing** is Off, 2x, 4x or 8x. Exports use at least 4x.
- **Dynamic resolution** is Off by default: every frame is drawn at the full render scale, the sharpest picture. **Auto** draws fewer pixels only while the graphics card itself keeps play under 120 FPS (or under a lower FPS limit), rebuilds those frames at full size with FSR 1's edge upscaling and sharpening, and goes back to full resolution when there is room. Smokes going up, another program's use of the graphics card and a busy CPU are not reasons to lower it. **Minimum resolution** sets how low it may go, and **Upscale sharpness** how strongly smaller frames are sharpened. Pausing, stills and exports are always full resolution. It is not used with an upscaler.
- **World detail** (Original, Medium, High, Ultra) chooses how the walls, floors and props of CS2 maps are drawn. Medium, High and Ultra use the game's own textures and shading, at up to 512, 1024 or 2048 pixels, and draw the scenery behind the map. Original keeps the earlier look. A change applies the next time a map loads, and maps without the texture layer always use Original.
- **Shading** adds a grade over the map's own colours (Warm CS:GO, or your own) in play, the editor and exports. It is off by default. A take you edited keeps the shading it was edited with.
- **Smoke quality** is Low (flat puffs), Medium, High or Very high. A video always gets at least High, unless the setting is Low.
- **FPS limit** caps how many frames a second the game draws (Off by default; 60 to 360), which lowers the load when another game shares the PC. **Latency mode** keeps the game from running ahead of the GPU: **Low** (the default) lets at most 2 drawn frames wait for the GPU, **Lowest** 1 (snappiest aim, can cost FPS when the GPU is busy), **Off** none. At the menu, on the pause screen and in a paused editor the game stops redrawing after a quarter second, so it does not spin a CPU core.
- **Reduced view distance** is for live play only; review and export always draw the full distance.

**Sound.** Bots' guns and footsteps, landings, ladders, bullet impacts, ricochets, near misses, body, kevlar and headshot hits, knives, grenades, fire, deaths and round sounds are placed in the world, with Counter-Strike 2's own samples, levels and falloff. Walls muffle them. The listener is the active camera, in play, review and export. There is a volume for guns and knives, footsteps, hits and impacts, grenades and bomb, and interface, a choice of stereo or headphone (HRTF) placement, and what slow motion (slower and lower, normal speed or silent) and running backwards (backwards too, or silent) do to sound. Takes record footsteps, landings, jumps and ladder steps; older takes get them from their recorded movement. **Footsteps, landings and ladders** turns them off everywhere.

**Benchmark.** **Run benchmark** walks from your team's spawn toward the sites with five moving bots. Use the same map, team, resolution and graphics settings when comparing runs. After warmup, the client measures up to 150 metres of travel. It reports average FPS, 1% low FPS from the slowest 1% of frame times, the 95th percentile frame time and the slowest route segment. Finishing or pressing **Esc** returns you to the paused session. The button is available on bot maps while recording and route playback are idle. The FPS overlay shows the last sampled second. **Save FPS CSV** saves frame timing, CPU render and simulation time, draw counts and the graphics renderer. Look for rows marked `benchmark` to separate the walk from ordinary gameplay.

**Memory.** After you leave a CS2 map for the menu, it stays loaded for up to three minutes, so playing it again starts without a reload; choosing another map releases it at once. Map colour textures are block compressed on the GPU (BC1, or BC3 when they carry alpha) as they load, which cuts their memory four to eight times in RAM and VRAM, and meshes merged into static batches, decode workers and their texture files are let go once the map is up. CS2 weapons, agents, hands and gloves are shared by all maps: identical images are kept once, and decoded copies are closed after upload. Up to 900 MB of these stay loaded so rebuying a weapon or changing map is fast; under 2 GB of free RAM the limit is 480 MB. What a map, loadout, open take, armory card or your gloves use is never released. Mirage measured about 2.7 GB across all app processes. A second match on the same map reuses its bot navigation.

### Buy menu

Press **B** to open the buy menu. It docks to the side so the weapon in your hands stays visible while you choose. Six category tabs run across the top, each with its number: **Pistols** (**1**), **Heavy** (**2**, shotguns and machine guns), **SMGs** (**3**), **Rifles** (**4**, including snipers), **Knives** (**5**) and **Grenades** (**6**). Click a tab or press its number while the menu is open; a category with nothing to pick hides its tab. The left column lists that category's installed weapons with their silhouettes, and clicking a row equips it. The equipped weapon is marked, and a model still loading shows **Loading.** on its row and equips once its map pack has read it.

Equipping a weapon fills the right column with its finishes: the stock entry first, then the decoded CS2 paint kits (376 kits across the 34 installed guns, 345 with a colour and normal map and 31 colour-only, named as in CS2). CS2 knives have no paint kits, and a weapon with none hides the finishes column. Click a finish to wear it on the weapon in hand; the stock row returns it to its authored paint. When the column has 14 or more entries a **Search finishes** field filters it by name. Your pick is saved with your settings and restored the next time that weapon is drawn. The arrow keys move within a column, Left and Right cross between the weapon list and its finishes, Enter chooses, and **Esc** backs out to the pause menu. The kits come from the packaged `assets/finishes/manifest.json`; the colour PNGs for all 376 kits and the normal maps for the 345 that have one must be present beside it (they are local payload and git-ignored).

## Prepared assets

The app loads the selected map's geometry, derives walkable collision and checks that the player can stand at spawn. Prepared maps can supply site locations for bot matches. Returning to the menu, or **Check again** in the lobby, finds newly prepared maps.

Open **B**, choose **Knives** (**5**), and pick the knife or colorway from the **Knife finishes** column beside it (when the list is long, **Search finishes** filters it by name). The app remembers the knife you carry between sessions and records knife changes in the take.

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

Blood splats use CS2's own blood decals: `py -3 tools/cs2/export-blood-decals.py` (same `--s2v` and `--vpk` defaults as the other tools) writes `assets/blood-decals/blood-atlas.png`. Without it, hits show the blood mist only. A body hit throws a floor spray past the victim (5-10 s) and splats the wall behind it, as in CS2.

To build several maps in one go, run `tools/cs2/build-cs-maps.sh <work dir> de_dust2:"Dust II" de_inferno:Inferno ...` from Git Bash. The work directory needs Source2Viewer-CLI in `source2viewer-cli/` and an anonymous DepotDownloader copy of the CS2 game files in `mirage-steam/` (app 730, depot 2347770). The script exports each map, downloads every `pak01` archive the export asks for (it stops when less than 8 GB of disk space is left), then bakes the lighting and sky, packs, installs and derives ladders. It runs from the work directory, so Source 2 Viewer's side output stays there. Logs go to `<work dir>/<map>-*.log`.

The packer hides entities a competitive round never shows (disabled brushes and `prop_dynamic` barriers such as Wingman 2v2 walls/doors and Retakes blockers, plus rotating doors), gives each merged fragment its own vertices, drops UV sets no material samples and exporter data the app does not read, stores normals as 8-bit values and fits the scene under 448 MiB. Ladders come from the physics mesh's ladder volumes and from pairs of ladder-model rails; each one is kept only if a simulated player can climb it to the floor above. `node tools/cs2/ladder-check.mjs <map> local-<name>` re-runs that climb on an installed pack, `tools/cs2/tighten-ladder-reach.mjs <map> local-<name> --write` gives each ladder the shortest grab distance that still climbs (CS2 attaches only when the hull touches the ladder), and `tools/cs2/ladder-descend-check.mjs` walks off each top and climbs down (`PRESET=csgo-standard` checks Competitive's 0.78 ladder speed). **Baked lighting.** CS2 lights world surfaces with a baked lightmap (sky and bounce light) plus the live sun, darkened by a baked sun shadow. `bake-lightmap.py` turns the map's `irradiance` and `direct_light_shadows` lightmaps into a 4096 layer (sky light relative to the sun's brightness in RGB, the sun shadow in alpha), and `--keep-lightmap-uv` keeps the matching atlas coordinates on lightmapped surfaces (Source 2 Viewer writes them as the last UV set, which is `TEXCOORD_2` on surfaces with a second texture mapping; the packer stores them as `TEXCOORD_1`). With `--layers <dir>` it also writes the CS2-fidelity layers: the sun shadow at the atlas's native size in its own 8-bit file (`baked-sun-shadow.png`, the channel `bakedshadowindex` names, gutters filled by masked dilation) and the irradiance as RGBM (`baked-irradiance-rgbm.png`); pass `-` as the output to skip the older combined layer. `tools/cs2/install-baked-lighting.py <pack dir> <layers dir>` adds them to an installed pack as new files under `source-baked-lighting/` with a `baked-lighting.json` descriptor bound to the pack's scene, and never touches existing files. The app uses them when present (filtering the shadow with a 4-tap B-spline on 8192 atlases, a single bilinear tap otherwise) and falls back to the combined layer when they are not. Props keep the sun and sky fill, as light probes light them in CS2. **Stationary lights.** CS2 does not bake every lamp: a `light_barn` or `light_omni2` with `directlight 3` is lit live and only its shadow is baked, into one of the other channels of `direct_light_shadows` (Train's lamps, Nuke, Ancient, Overpass). `py -3 tools/cs2/install-stationary-lights.py <pack dir> <entities.vents> --vpk <map>.vpk --pak <csgo>/pak01_dir.vpk --s2v <Source2Viewer-CLI.exe> --work <scratch dir>` (or `--decoded` and `--cookies` for files already decoded) writes each light as the constants of CS2's barn-light loop, the shadow channels (gutters filled, at most 4096) and the light cookies into `source-baked-lighting/stationary-*`, pinned to the scene like the other layers; `--check` prints what each light puts on the floor under it. The world shader then adds them to the baked light: inside the light's frustum and box, colour times the near and far skirts, the inverse square from the frustum's apex, the distance and angle fades, the baked shadow, the soft edge or cookie and N·L. Only the diffuse light is drawn (no highlight), on lightmapped surfaces only; `globalThis.strafeCsStationaryLights = 'off'` before a map loads leaves them out for comparison. **Sky.** `bake-sky.py` turns the panorama named by the map's `env_sky` into a 2048×1024 sky layer, turned by the entity's yaw and scaled by its brightness; below the horizon, which CS2 covers with 3D skybox scenery, it fades to the horizon haze. Distant geometry fogs toward that haze, and the editor's looks dim and fog the sky. Maps whose sky only lights the scene (Ancient) keep a gradient sky. Water, glass and sealing surfaces, which export as blank white materials, are shaded from their CS2 parameters in the app. **Only above Original detail:** `csgo_environment_blend` surfaces (much of Inferno, Ancient, Overpass and Train) show both their layers, and `csgo_environment` texture tints are applied. Original shows only the first layer and no tints. In CS2 the second layer's weight is `TEXCOORD4.x` (`saturate(x * 1.1 - 0.05)`) shaped by both layers' height maps (red channel), and each layer's `g_vTextureColorTint` applies only where its height map's green channel (the tint mask, after `g_fTintMaskContrast`/`Brightness`) allows (Source 2 Viewer's `Renderer/Shaders/csgo/csgo_environment_blend.frag.slang` is the reference). The installer links the CS2 armory, sounds and team models from the Mirage pack and adds the lighting layer when it exists. The second install pins the derived ladders to the scene. Register the map in `src/prepared-catalog.cjs` with `external: true`. For a hand-built pack whose manifest carries more than the installer writes (Mirage's collision, entities and breakable vents), pack and bake as above and run `py -3 tools/cs2/replace-cs-scene.py <pack dir> <prepared>` instead of the installer: it swaps the scene, adds the lighting layer, re-pins the sites, ladders and props to the new scene and keeps the previous manifest and scene as `*.before-baked-lighting`.

The steps the build script does beyond the ones above, and settings for it, are environment variables: `CS_STAGE=install` uses a finished export, `CS_STEPS=bake,pack,finish` runs a part of the build, `CS_LOCK` names a script that wraps the heavy steps, `CS_EXPORTS` moves a finished export to another drive, and `CS_MIN_FREE_GB` stops the build before the disk is full.

A pack's `source-sites/sites.json` carries the map's own data: spawns, bomb sites with their boxes, hostage rescue zones, buy zones and named places. `tools/cs2/extract-map-zones.py` writes `zones.json` from a CS2 VPK or a CS:GO BSP, and `py -3 tools/cs2/install-cs-map.py --sites <zones.json> <pack dir>` updates an installed pack without touching its scene. `tools/cs2/extract-overviews.py <game/csgo> <codes...>` (or `<csgo game/csgo> --csgo [names]`) writes the radar pictures.

`node tools/cs2/fix-ladder-landings.mjs <codename> ... [--from <backup folder>] [--write <backup folder>]` climbs every ladder of an installed pack with the app's own movement code and reports or corrects where it leads. Without `--write` it changes nothing. With it, it backs up `traversal.json` and `map-manifest.json` and updates the manifest hash. `COLLISION_CACHE` may name a folder with cached collision grids. `derive-ladders.mjs` uses the same search for new packs.

### World detail layers

World detail above Original reads three extra folders of an installed CS2 pack, made from the game's own files. The scene and the manifest stay as they are. Each layer names the scene it was made for, so run the tools again after repacking a scene; until then the old layer is ignored.

```powershell
python tools/cs2/pack-source-textures.py <game dir> <pack dir> --2048
python tools/cs2/pack-source-light.py <game dir> <pack dir>
python tools/cs2/pack-source-skybox.py <game dir> <pack dir>
```

The first writes `source-textures/`: the game's compressed textures, one row per material, and the vertex paint and second UV set that `scene.glb` lacks. It takes about 170-760 MiB and 0.5-3 minutes per map and needs numpy, lz4, pillow and texture2ddecoder. `--all <maps dir>` covers every installed map the game folder has, `--exports <dir>` says where the `<code>-export` folders are, `--2048` adds the Ultra level, and `--out <dir>` builds without installing. The second writes the map's baked light with its probes and cubemaps, the third the scenery behind the map. The nine Active duty maps have these layers here. Overlays, glass, water, effects, unlit, parallax and animated materials keep the Original drawing. Tests: `python tools/cs2/test_world_layers.py` and `python tools/cs2/test_source_light.py`.

### CS:GO maps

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

### Map pictures, sounds and effects

Map pictures and badges live in `assets/map-thumbs` (`<code>.jpg`, 1280 x 720, and `badge-<code>.png`). `node tools/cs2/export-map-pictures.mjs [--csgo <CS:GO pak01_dir.vpk>] [code ...]` exports the games' own map screenshots and badges from local game files. For maps that have none, `npm run build && node tools/smoke/capture-map-thumbs.mjs [code ...]` photographs every installed map without a picture, off screen; contact sheets land in `build/thumb-capture`, and `--pick <n> <code>` swaps in another shot without starting the app. A map without a picture shows a plain tile.

These come from your own game files and are not in git. Without them the app still runs, but what they hold is missing:

| Command | Writes |
| --- | --- |
| `python tools/cs2/extract-world-audio.py` | `assets/audio/world`: the sounds placed in the world (549 samples, 9 MB) |
| `python tools/cs2/export-impact-fx.py` | `assets/impact-fx` (4 MB) and `src/impact-fx-table.mjs`: bullet marks, dust and sparks |
| `python tools/cs2/export-utility-assets.py` | `assets/utility`: fire, explosion and smoke pictures. Without them smoke still hides and flashes still blind |
| `python tools/cs2/build-legacy-pov.py` | `assets/legacy-pov` (65 MB): stock weapon sheets for the CS:GO viewmodels. `--csgo <CS:GO pak01_dir.vpk> --force` gives the AWP its stock olive paint from the game's own textures |

After a CS2 update, regenerate the weapon numbers with `node tools/cs2/export-weapon-data.mjs` and `node tools/cs2/export-hitboxes.mjs`.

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

Every installed Counter-Strike pack, of both games, carries the same 62-slot armory: the six original guns, the 28 packed CS2 guns (slots 46-73) and the 17 CS2 knives (slots 74-90). Every one of the 62 slots has a hash-pinned first-person rig with the full clip contract (`idle`, `equip`, `fire`, `reload`, `inspect` for guns; `idle`, `equip`, `fire`, `secondary`, `inspect` for knives; `idle`, `equip`, `fire`, `inspect` for grenades). Slots 46-90 now play CS2's viewmodel clips instead of the original template rigs: `tools/cs2/swap-pov-clips.py` rebuilds one slot at a time from that weapon's decoded clips (see its docstring for `--slot`, `--held`, `--template`, `--clips` and `--out`), with `--profile gun` for the 28 gun viewmodels (`idle`, `draw`, `shoot1`, `reload`, `lookat01`; M4A1-S shares the M4A4 set, and G3SG1, M249 and Dual Berettas fall back to a same-weapon stem for one clip each) while keeping the held model's merged `Muzzle` at the true barrel position, and `--profile knife` for the 17 knives. The game's own audio is installed per pack as `armoryAudio` (431 clip entries, 419 unique WAV files, covering every slot's fire, equip, reload, zoom, swing, hit and stab actions), and the seven exported glove layers (`glove-sporty`, `glove-slick`, `glove-specialist`, `glove-handwrap`, `glove-motorcycle`, `glove-bloodhound`, `glove-brokenfang`) sit beside `ct-hands.glb` under `source-teams/`.

Audit the installed packs with `node build/weapon-animation-parity-check.mjs --all --fail-on-issues` (animation/POV contract and hashes), `python build/armory_audit.py` (every armory hash pin) and `python tools/cs2/audit-weapon-audio-parity.py` (audio coverage and content hashes). `node build/weapon-animation-live-check.mjs --slots 0,46,51,71,12,74,37` drives the live Electron practice session and records clip, muzzle-flash and audio evidence per slot.

### CS2 knives

The 17 knives in slots 74-90 use their own end-to-end helper, `tools/cs2/prepare-knife-armory.py`. It reads `weapons/models/knife/knife_<name>/weapon_knife_<name>.glb` from the export directory and packs a held model with `pack-held-model.py`: a CS2 knife ships a single `body_legacy` mesh, so the legacy body is kept, no `Muzzle` is written, and `--max-texture` defaults to 4096. `--pov` first builds each template-swapped first-person model from the installed Karambit rig, `de_mirage/source-armory/slot-12-pov.glb`; each slot's POV is then rebuilt by running `tools/cs2/swap-pov-clips.py --profile knife` with that slot's packed model, the Karambit template and the decoded knife clips, and reinstalling it with `install-weapon.py --pov`, so each knife's `idle`, `equip`, `fire`, `secondary` and `inspect` clips come from its own decoded CS2 viewmodel set (Navaja uses its documented `heavy_backstab_navaja` clip for `secondary`). `--install` writes every packed knife into all installed `de_*` packs through `install-weapon.py`, and `--only 74,75` limits the slots:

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

The seven other glove layers come from `tools/cs2/install-glove-layers.mjs`. It packs the sporty, slick (Driver), specialist, handwrap, motorcycle, bloodhound and brokenfang exports from `build/glove-export-extra/` (and `build/counter-strike-export/glove-export/` for sporty) into `source-teams/glove-<layer>.glb` and a `.json` sidecar per layer in every `de_*` pack that has `source-teams/ct.glb`. It embeds each layer's PNGs and keeps both the `.viewmodel` and `.worldmodel` scene nodes, because the first-person binder uses the viewmodel parts and the third-person player rig uses the worldmodel parts. The maps directory defaults to `%USERPROFILE%\Documents\cs-sim\maps`; the script refuses to overwrite a different existing layer unless `--force` is passed, and leaves `ct-hands.*` and `map-manifest.json` alone:

```powershell
node tools/cs2/install-glove-layers.mjs
```

The app binds `ct-hands.glb` to the Counter-Terrorist default hands, and the **Hardknuckle (installed)** setting can bind it for either side; the Terrorist default remains the embedded fingerless set. The glove picker binds a kit's decoded colour and normal maps to whichever installed layer the kit belongs to; when no installed layer fits, the authored hands stay in use. `install-gloves.mjs` accepts only the hardknuckle viewmodel mesh, and it writes with exclusive create: to change an installed `ct-hands` layer, delete `source-teams/ct-hands.glb` and `ct-hands.json` from each pack first.
## Edit clips

This section says what the editor does.

Press **End game** in the pause menu to finish recording and open the take in the editor (or use **Load take**). Everything below is saved inside the take, so **Save take** keeps your camera path and look for next time. Leaving the editor never loses work: every take you review is kept with its latest edit under **Recent** in the **Take library** (a new recording straight away, a take opened from a file once you change it, and a change made just before you leave or close the app). The newest 12 stay there; **Save take** keeps one for good. **Discard take**, pressed twice, throws a new recording away and moves its kept copy to the Recycle Bin. **Takes** (lobby and pause menu; **File > Take manager** or **Manage** in the editor) lists every saved and recent take with its map, length and date, to search, open, rename, keep, show in Explorer or move to the Recycle Bin.

**Window.** The left side has the cameras, the moments of the take and the way to your takes. The right side has the settings in four tabs (Camera, Scene, Look, Time) of folding sections, and a closed section says what it is set to. **Export** at the top right makes the video; the part it covers is a coloured band on the timeline. The timeline has a track for each kind of key; tracks for speed, shots, lens, roll, cues and actors appear once the film uses them. **Ctrl+K** searches every action and every setting, **F1** lists the shortcuts, and **Settings > Keys** changes them. **Ctrl+Z** takes back any step and names it, **\\** opens the history. The line at the bottom shows the last message, and then the keys that do something right now. The wheel over the timeline zooms it around the pointer, up to 64×. Panels resize by their seams, and **View > Layouts** has ready-made layouts and keeps your own.

**Camera.** Fly with **WASD**, the held right mouse button and the wheel, and press **K** to key the camera; two keys make a path, drawn into the map while you fly (renders never include it). Any fly key or a right-mouse press starts the free cam from the current view. **Delete** removes the selected keys, or the key at the playhead when none is selected; **,** / **.** jump between keys. Click a diamond to select it (Ctrl adds, Shift selects a range), or drag across empty track space to select several, over several tracks if you like. Drag a diamond to retime it; it sticks to nearby keys, marks and the playhead (hold Shift to drag freely), and **Esc** gives any drag up. In the free cam you can also click and drag the keys in the picture. **Track player** makes the camera watch, follow or orbit somebody, look out of their eyes, or sit on their head, chest, hand or hips; each key keeps its picture. It can also follow a grenade the player threw, or stay aimed at a place: right-click the picture for **Aim here** and **Keep aimed here**. **Walk on the ground** keeps the free cam at eye height and out of walls, **Saved views** keeps places for each map, and the handheld shake has ready-made styles. The player's own path can be drawn into the picture while you work. A path can have one smooth curve, even speed, an exact length and a timing curve for each stretch. Lenses can be typed as `35mm` or degrees, and lens and roll can have keys of their own. The camera monitor (**Y**) shows what the film sees while you fly. Takes filmed before the new camera motion keep their original one; **Use the new motion** on the Camera page, or choosing a **Key ease**, switches the film. **Feel** smooths the recorded aim, changes the recoil on the view, leans into strafes and adds hand shake, without changing the take.

**Shots.** A film can have several cameras. **T** cuts to the one you are on and **Shift+V** to first person; **Glide in** flies over instead of cutting, and **Split screen** shows two to four at once. Ready-made moves (orbit, push in, pull out, crane, track beside, dolly zoom, rise away, reveal, whip, in and out of the eyes, frozen orbit) pick a side the map leaves clear and make ordinary keys; choosing another one straight away replaces the last. **U** records a flight as a path while the film plays. Moves can be saved for other takes, and the camera can be exported for Blender, After Effects, or as CSV or JSON; CSV and JSON can be imported.

**Actors.** Everybody recorded can be moved, turned, hidden, renamed, or given another team, weapon or finish. **Add an actor** puts somebody new in the scene, **Play along** lets you play in it yourself and turns that into an actor, and **Import a take** adds the people of another take on the same map. Actors move by recordings and by routes you draw. Explosions, smoke, fire, flashbangs, light flashes, gunshots and sounds go off where you click. The recording itself is never changed: **Reset** makes a person as recorded again.

**Time.** **B** makes slow motion, **F** freezes, **Shift+R** rewinds, and the Time tab has ready-made speed shapes from 0.05x to 8x. The camera follows the film's time and the scene follows the take's, so the camera can move through a freeze. **Shift+T** trims the film to the marks, **Only the kills** and **Only the movement** cut everything else, and **Whole take** brings it all back. There are loops, markers, typed times and up to 12 versions of a film in one take. The preview runs from 0.1x to 8x without changing the film. The **Moments** list has the kills and the runs of bhops, jumpbugs and edgebugs. It jumps to one, marks it, or makes a clip of it, also with a camera on it (first person, frozen orbit, a whip to the next kill, or running along).

**Look.** Pick a preset or set light, sky, exposure, fog, rain, snow, dust, lightning and a grade; every setting can be keyed, with curves in the **Graph Editor** (**Shift+F3**), which also has the camera's own curves. Rain, snow and lightning run on the take's clock, so slow motion slows the drops and every render of a take strikes at the same moments. **Focus** (**Shift+F** and a click) keeps a player, the gun or a distance sharp, moves from one to the other between keys, and can blur like a lens with an f-stop. Focus on somebody or with an f-stop works together with the camera's **Motion blur**; the simple blur of older looks waits while motion blur is above zero. The weapon stays sharp. Double-click a slider to reset it, or right-click it to type a value. The look shows in the editor, in still frames and in rendered video; gameplay keeps the map's normal lighting.

**Effects.** Styles (one colour, dream, VHS, cel shade), fades, highlighted players against a grey or painted world, players through walls, green screen, hiding players or the gun, flashes, waves, zoom, shake and lightning on kills, rain on the lens, and your own look shaders in GLSL.

**Sun and atmosphere (Scene tab).** The **Sun** group places the sun: drag on the sky pad, whose middle is wherever the camera looks (left and right are your left and right, up is higher; arrow keys nudge it), or use **Left**, **Front** (backlight), **Right**, **Behind** and **Aim** (the sun exactly where the camera looks), or **Morning**, **Daylight** and **Sunset**, which also warm the light. **Direction** and **Height** are the same placement as sliders and can be keyed (the direction turns the short way round). **Reset sun** goes back to the map's own sun. Moving the sun moves the shadows: on Counter-Strike maps the baked sun shadow belongs to the map's own sun, so a placed sun swaps it for a live shadow map while the baked sky and bounce light stay; a procedural sky's sun disc follows it. **Shadow softness** blurs the live shadows. **Sun over time** sets the hour or sweeps the sun over the marked part. The **Atmosphere** group adds **Height fog** (a layer at **Fog layer** metres that thins with height at **Fog falloff**, lit toward the sun; **Haze**, **Mist**, **Heavy** and **Clear** presets, and **Layer at camera**), **Light shafts** (sunbeams through the air toward the sun) and **Ambient occlusion** (contact shadow in corners and under objects, **AO radius** in metres). They are drawn on the world before the weapon, so the gun stays clean. The **Reflections** group traces a mirror ray for every pixel through the frame's own depth (screen-space ray tracing), so floors reflect the real map, players and sky: **Glossy floors** gives stone and tile a sheen at low angles, **Wet ground** soaks level ground (darker, with a blurred reflection), and **Puddles** lays standing water that mirrors sharply; **Polished**, **After rain**, **Storm** (with rain) and **Dry** are presets. Only what is on screen can be reflected: a ray that leaves the frame shows the sky when it points at sky, and otherwise fades to the surface's own colour. While previewing, a moving or keyed sun redraws its shadows a few times a second; exported videos and stills redraw them every frame. **Film lights** adds up to four lights with colour, reach and cone, which can stay put or move with the camera or the player. They light the map and the players, not the gun in your hand, and only what is in the picture casts their shadows.

**Weapon.** The take can have its own viewmodel framing, bob and sway, and its own finish for each weapon, whatever your settings are.

**Export.** **Render video** writes the chosen range (the marks, the whole film, the camera path or the loop) straight to disk, so long clips do not have to fit in memory; an MP4 can be up to 15 minutes. **PNG frames** makes a folder with the numbered pictures, `sound.wav`, `look.json` and `timing.json` (time, camera and kills per frame). ProRes 422 HQ, DNxHR HQ and 10-bit H.265 need ffmpeg on this computer; cs-sim looks for it when you choose one of them, or you pick it with **Find ffmpeg…**. MP4 and PNG frames never need it. **Preset** sets size, rate, quality, blending and fades at once and shows Custom once you change one of them. Choose 720p to 4K or a typed size, aspect ratio (16:9, 21:9, 4:3, 1:1, 4:5 or 9:16; a guide shows the crop), 24 to 480 FPS or a typed rate, and quality (standard, high or max bitrate, or **Fit 10 MB** / **Fit 50 MB**, which works the bitrate out from the clip's length and sound). You can add a speed counter, a key overlay (W A S D, jump and duck), the take-off speed and distance of a jump (all three under the middle, at the bottom or in the lower left corner, in the size you choose), your crosshair from the HUD settings (first person only, hidden while scoped) and a Counter-Strike 2 **kill feed** for the take's kills (the game's own death notice: weapon icon, headshot, no-scope and in-air marks, your name from the HUD settings in the red-outlined row, random player names for everyone else), hide the weapon in first person and turn on **Show bots through walls in replay**. **Game sound in the video** adds the take's sounds as an AAC track. **Frame blending** renders 4 to 32 moments inside every frame and averages them: the smooth motion blur of CS edits (it replaces the camera motion blur in that render, and render time grows with the sample count). **Shutter** sets how much of each frame the blend covers, from 45° to 360°, and can be centred on the frame. **Supersampling** (1.5×, 2× or 3×) draws every frame and still larger and filters it down in linear light. **Fade in** and **Fade out** (up to 2 s) fade the picture and the game sound from and to black. **Layers** save a clean plate without players, a player matte, depth and normals beside the picture; each one renders the clip once more.

**P** previews the finished frame and **Shift+G** saves a clean one. Stills can be up to four times as large, and **Thumbnail layers** saves the frame, the players cut out, the map without them, the matte and the depth. The **Render list** collects films, also from other takes and maps, and renders each of them or joins them in one video; it is still there the next time you start. **Open** puts a film from the list back on to work on, and joined films can cut, go through black or have a white flash between them. Renders go to `Videos\cs-sim` or the folder you choose under **Saving**. Turn on **Save without asking** in the editor's settings to skip the save dialog (files are named after the map, the kills or the movement, and the day, or what you type under **File name**; a number is added when the name is taken, so nothing is overwritten). **Make a folder for each video** puts every video in a new folder with its name, together with its look file and layers. **Open video** plays the last video you saved and **Show in folder** opens its folder. Before a render the page checks that it fits on the disk, warns when memory is low and offers one lower setting. The progress bar shows the time left, the taskbar shows it too, and a silent notification says when a render is done and the window is not in front. The Tauri build has no folder or layer export.

## Save takes

- **Save take** writes the full versioned `.json` take, including movement, weapon events, zoom, bot state and the edit. **Load take** reopens a saved take.
- **Render video** (see Edit clips) saves H.264 MP4 unless you choose another format.

## Develop

After `npm run build`, run `node tools/smoke/benchmark.mjs Mirage practice`, `node tools/smoke/benchmark.mjs Nuke match` or `node tools/smoke/benchmark.mjs Vertigo practice` to test warmup cancellation, completion and return to the original mode with installed maps. The hidden GPU window uses an isolated profile. It writes the summary and per-segment timings to `build/benchmark-<map>-<mode>/result.json`.

Run `node tools/smoke/vertigo-play.mjs` to check both spawn decks, the ladder landing, site clearance and five moving bots against the installed Vertigo collision mesh. Run `node tools/smoke/map-smoke.mjs build/vertigo-review local-vertigo` to save pictures of the map.

More checks, all off screen:

| Command | Checks |
| --- | --- |
| `node tools/smoke/map-check.mjs <out folder> <codes...>` | Loads maps and saves two pictures and a JSON per map |
| `node tools/smoke/map-bots.mjs <code> [seeds] [seconds]` | Without a window: bots reach every objective; exit 1 below 95%. `TRACE=1` prints where late bots were, `COLLISION_CACHE=<folder>` keeps the collision grid |
| `node tools/smoke/lobby.mjs [--play <code>]` | The lobby; with `--play` also a failed map load and map change, and the way back |
| `node tools/smoke/impact-fx.mjs <out> [map code] [names]` | Marks, body hits, sprays, casings and tracers, and a short live fight |
| `node tools/smoke/utility-fx.mjs <out> [map code] [names]` | Every grenade effect, and its GPU cost |
| `node tools/smoke/director-review.mjs <take> <dir>` | Scrubbing in both directions, exported frames against stills, and Esc during drags |
| `node tools/smoke/director-layout.mjs <take> <dir> <w>x<h>` | Editor text that does not fit |

The editor's features register their commands, tracks and panels through `src/editor-registry.mjs` (`src/editor-rooms.mjs` says in which section of which tab a panel goes); the menu item, key, settings row, help line and search entry follow from that one description. `src/asset-folders.json` lists every asset folder the page may ask for. Add new folders there and to `build.files` in package.json; `tests/packaged-assets.test.mjs` fails otherwise. The Tauri build keeps `assets/finishes` beside the exe, so move the whole `release/tauri` folder, not only the exe.

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
npm test
npm run package:win
```
