# cs-sim

An offline Windows sandbox for recording Source-style movement takes. Play in practice or bot elimination, scrub the result, and save an editable take or render a clean 1080p video.

cs-sim is an unofficial fan project. The repo and Windows package include only the sandbox's own code and assets. The app reads your local map and weapon packs and operates offline.

## Play and record

Double-click `launch.bat` in the project folder and choose an installed map. It opens the current Windows release or runs `npm start` when a build is absent. It looks for maps in `Documents\cs-sim\maps\<codename>\map-manifest.json`. The map picker shows standard 5v5 maps. Older takes can still open when their map pack is installed.

With the local Mirage pack installed, choose **Mirage** and select **Terrorists** or **Counter-Terrorists**. Practice starts at that team's spawn. **1v5 Bots** uses the opposing team's models and spawns. Keys **1**, **2**, and **3** equip the pack's rifle, sidearm, and knife. A P250 appears in the Mirage armory when the installed pack includes its models, first-person animations, and audio. Mirage uses competitive movement with weapon-based run speeds and **Left Shift** to walk. **Auto bhop** is available in Movement. Shoot or knife either vent cover to open the passage. Walk into a ladder to climb, use backward movement to descend while attached, or jump to let go. CS maps show no HUD beyond your crosshair and the movement indicators beneath it: speed, takeoff speed after a jump, and the eb, jb, ej and px binds while you hold them. A CS map opens with your starting weapons, and the rest of the armory loads in the background.

**Nuke** sits beside Mirage in the **CS2** tab once its pack is installed. It uses the same CS2 armory, weapon sounds and team models as Mirage, and its ladders climb like Mirage's. Nuke has no breakable vents.

Rounds have no time limit. The app remembers your sensitivity, bindings, map, skins, loadouts, and export options across restarts. Portable builds share these preferences in `%APPDATA%\cs-sim\settings.sqlite` and import existing preferences on first use.

Open **Esc → Movement** to rebind movement, jump, crouch, both landing assists, and inspect. Click a binding, then press a key, click a mouse button, or scroll the wheel. An unassigned wheel direction still jumps. If you assign left click to an action, that action takes priority over firing.

**Esc → Mouse** has sensitivity, raw input, and light smoothing. In **Movement**, Realistic pixel surf lets you descend along a wall, and Creative holds your height once you catch the wall. Release the bind to fall normally. Enable **Allow jumping on pixel surfs** for a normal-height jump on a fresh press of your jump bind. Adjust **Jumpbug boost** to change the jumpbug launch speed. It defaults to 0.95? the normal jump impulse.

**Esc → Graphics → Render scale** changes the live rendering resolution. It defaults to 85%. Try 65% when the game is struggling to keep up.

Use **Esc → View & Keys** to adjust viewmodel FOV and move the hands and weapon along X, Y, and Z. Choose **Save custom** to keep your setup and **Load custom** to recall it after trying another preset. The FPS overlay shows the last sampled second. After a slow stretch, use **Esc → Graphics → Save FPS log** to save frame timing, CPU render and simulation time, draw counts, and the reported graphics renderer to CSV.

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
| F9 | Start recording or go to take review |
| Esc | Pause and open settings |

Shots move both the camera and the next shot's aim. Sustained fire climbs, and recoil settles after you release fire. New takes capture the adjusted view angles and world-space shot traces for playback. A gunshot trace continues briefly through weapon swaps.

The **CS:GO KZTimer** preset matches the GOKZ KZTimer mode at 128 tick: 6.5 ground acceleration, 100 air acceleration with the 30-unit air wish-speed cap, friction 5 and no stamina. Turning into a strafe on the ground builds a prestrafe toward 276 u/s, and a perfect bhop (a jump on the landing tick) leaves at no more than 380 u/s. Airborne speed is otherwise uncapped. **CS:GO Competitive** uses the Valve defaults: 5.5 acceleration, 12 air acceleration, friction 5.2, a takeoff limit of 1.1 times your weapon's run speed and ladders at 0.78 speed. Competitive does not model stamina.

Both presets use the CS:GO player: 72 units tall, 54 crouched, eyes at 64 and 46 units, 18-unit steps and an 80 u/s stop speed. A jump peaks at 57 units, and crouching in the air raises your feet 9 units, so jump-then-crouch reaches blocks about 9 units higher than a standing jump. One Source unit is one inch (2.54 cm), the scale CS map packs use, so speeds and heights match the maps exactly. The player is still 25 units wide rather than CS:GO's 32.

For combat takes in Practice, aim at a clear floor and open **Esc → Session → Place at crosshair**. Start recording to enable enemy fire. **Back to sandbox** resets your take and keeps the enemy positions for another attempt. **Esc → Viewmodel** has lateral and vertical bob, bob cycle length, and turn sway.

## Prepared assets

The app loads the selected map's geometry, derives walkable collision and checks that the player can stand at spawn. Prepared maps can supply site locations for bot matches. **Upcoming maps** shows the default preparation order for standard 5v5 maps that still need a pack. Returning to the menu discovers newly prepared maps and moves them into the playable list.

Open **B → Knives**, search by name and select the knife or colorway you want. The app remembers your selection between sessions and records knife changes in the take.

To prepare another CS2 map, export its world with Source 2 Viewer's CLI (`-f maps/<map>/world.vwrld_c --gltf_export_format glb --gltf_export_materials`). The map's lightmap (`maps/<map>/lightmaps/irradiance.vtex_c`) and entities (`maps/<map>/entities/default_ents.vents_c`) are decompiled with `-d`. Then run, from the repository root:

```powershell
py -3 tools/cs2/pack-cs-map.py <export>/maps/<map>/world.glb <prepared>/scene.glb
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$env:USERPROFILE\Documents\cs-sim\maps" <map> <Name> <map>.vpk
node tools/cs2/derive-ladders.mjs <map> local-<name> --write <prepared>/traversal.json
py -3 tools/cs2/install-cs-map.py <prepared> <entities.vents> "$env:USERPROFILE\Documents\cs-sim\maps" <map> <Name> <map>.vpk
```

Put the 4096×4096 lightmap at `<prepared>/irradiance.png` before installing: the HDR irradiance clipped to 0–1, linear, 8-bit. The packer gives each merged fragment its own vertices and fits the scene under 256 MiB. The installer links the CS2 armory, sounds and team models from the Mirage pack. The second install pins the derived ladders to the scene. Register the map in `src/prepared-catalog.cjs` with `external: true`.

## Save takes

- **Save take** writes the full versioned `.json` take, including movement, weapon events, zoom, and bot state. **Review clip** opens playback, trimming, and video export.
- **Render video** renders the marked range in the selected camera at 1080p and 30, 60, 120, or 240 FPS. It saves MP4 when H.264 encoding is available and WebM otherwise.

## Develop

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
npm test
npm run package:win
```
