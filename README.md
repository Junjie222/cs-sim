# cs-sim

An offline Windows sandbox for recording Source-style movement takes and turning them into clips. Play in practice or bot elimination, then film the take in the built-in editor with a free camera, keyframed camera paths and scene looks (night, dusk, fog, colour grades), and render it straight to an MP4.

cs-sim is an unofficial fan project and is not affiliated with Valve. It reads your local map and weapon packs and operates offline. Competitive ground acceleration and grenade flight physics are adapted from [cs2.c](https://github.com/Infatoshi/cs2.c/tree/f871e709705d9fcb00e20cd5d5b0d9c443504396) under the MIT license.

## Play and record

Double-click `launch.bat` in the project folder. It builds and runs the current source when the project tools are installed (`npm install`), and otherwise opens the packaged Windows release. It looks for maps in the library in Documents (`maps\<codename>\map-manifest.json`, see [Maps, weapons and game files](#maps-weapons-and-game-files)). Older takes can still open when their map pack is installed.

To start straight in a take, run `node_modules\electron\dist\electron.exe . --open-take=<file> --at=<seconds> --camera=free` (`--at` and `--camera=pov|free` can be left out).

### Choose a map

The lobby lists every installed map with its picture, in groups: Active duty, CS2, CS:GO, Arms race, Hostage, KZ and surf, and Other. Arms race and Hostage hold the maps of both games; a CS:GO map carries a CS:GO mark. Your favourites (the star on a tile) and the last four maps you played come first. Type anywhere to search by name, codename or what the tile says (`dust`, `de_cache`, `wingman`), use the arrow keys to move, press Enter to pick a map and Enter again, or double-click, to play it; Escape clears the search. **Not installed** also lists the maps without a pack; picking one shows the folder its pack belongs in. **Check again** in that message finds a pack you just added. While a map loads, the screen shows its picture, the current step and how much has been read. If a map cannot start, the lobby says why and offers **Try again**, **Open maps folder** or **Check again** where they help.

Beside the maps you choose the mode (**Practice** or **1v5 Bots**), the side with **Play as**, the site the enemies hold, the round (**Full buy** or **Pistol round**) and the movement. Practice starts at your team's spawn, or at a start point you pick under **Session**. The bots use the opposing team's models and spawns. A CS map opens with your starting weapons, and the rest of the armory loads in the background. All Counter-Strike maps share one armory with the same weapons, sounds and team models.

Rounds have no time limit. cs-sim remembers your sensitivity, bindings, map, skins, loadouts, and export options across restarts. Portable builds share these preferences in `%APPDATA%\cs-sim\settings.sqlite` and import existing preferences on first use.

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

The **CS:GO KZTimer** preset uses the settings of the GOKZ KZTimer mode at 128 tick: 6.5 ground acceleration, 100 air acceleration with the 30-unit air wish-speed cap, friction 5 and no stamina. Turning into a strafe on the ground builds a prestrafe toward 276 u/s, and a perfect bhop (a jump on the landing tick) leaves at no more than 380 u/s. Airborne speed is otherwise uncapped. **CS:GO Competitive** uses the Valve defaults: 5.5 acceleration, 12 air acceleration, friction 5.2, a takeoff limit of 1.1 times your weapon's run speed and ladders at 0.78 speed. Its air acceleration steps at 64 Hz, the rate of CS2 and Valve matchmaking, so an air strafe gains what it does there rather than the larger 128-tick amount. It has no stamina, so unlike in the game every bunny hop reaches the full 57 units. A jump that comes down onto the face of a stair riser lands on its tread and keeps its speed, standing in for the clip ramp a Source staircase carries.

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

## Maps, weapons and game files

cs-sim contains no files from Counter-Strike or any other game. Everything it shows of a game is made from the copy installed on your own computer and stays in the library in your Documents folder:

| Folder in `Documents\cs-sim` | What it holds |
| --- | --- |
| `maps\<codename>` | A map pack: the map with its light, collision, ladders, bomb sites, weapons and players |
| `game-files` | Pictures, sounds, weapon finishes and glove textures shared by all maps, under `assets\...` |

A computer with a `Documents\cs-sim` folder from an earlier version keeps using that one; the same goes for the settings in `%APPDATA%\cs-sim`. Without the game files the app still runs: it draws its own icons, scope ring and lettering, and is silent where a sound is missing. `CSSIM_GAME_FILES` can name another folder for them.

[tools/README.md](tools/README.md) says how the packs are made.

## Edit clips

[GUIDE.md](GUIDE.md) is the guide for making a clip, from opening a take to the finished video, with every page and key. This section says what the editor does.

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

The editor's features register their commands, tracks and panels through `src/editor-registry.mjs` (`src/editor-rooms.mjs` says in which section of which tab a panel goes); the menu item, key, settings row, help line and search entry follow from that one description. `src/asset-folders.json` lists every folder of game files the page may ask for; they are served from the library and never packaged, and `tests/packaged-assets.test.mjs` fails when one is. Tests that need game files skip when there are none.

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
npm test
npm run package:win
```
