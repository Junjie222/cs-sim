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

On local CS maps, **Play as** selects the team. The default T hands use the embedded fingerless gloves. CT hardknuckles require a local first-person glove layer. Install it with `node tools/cs2/install-gloves.mjs <glove_hardknuckle.glb> <maps-directory>` with the exported PNGs beside the GLB. Without that layer the embedded hands remain in use. Pistol entries that share another model identify it in the buy menu.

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
| B | Choose a locally available weapon in practice or a bot match |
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

Open **B → Knives**, search by name and select the knife or colorway you want. The app remembers your selection between sessions and records knife changes in the take.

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
