# Playing and recording

Everything about the game side of cs-sim: maps, controls, weapons, movement and settings. [GUIDE.md](GUIDE.md) is about the editor.

## Choose a map

The lobby lists every installed map with its picture, in groups: Active duty, CS2, CS:GO, Arms race, Hostage and KZ and surf. Arms race and Hostage hold the maps of both games; a CS:GO map carries a CS:GO mark. Your favourites (the star on a tile) and the last four maps you played come first. Type anywhere to search by name, codename or what the tile says (`dust`, `de_cache`, `wingman`), use the arrow keys to move, press Enter to pick a map and Enter again, or double-click, to play it; Escape clears the search. The **not installed** button also lists the maps without a pack; picking one shows the folder its pack belongs in. **Check again** in that message finds a pack you just added. While a map loads, the screen shows its picture, the current step and how much has been read. If a map cannot start, the lobby says why and offers **Try again**, **Open maps folder** or **Check again** where they help.

Beside the maps you choose the mode (**Practice** or **1v5 bots**), the side with **Play as**, the site the enemies hold, the round (**Full buy** or **Pistol round**) and the movement. Practice starts at your team's spawn, or at a start point you pick under **Session**. The bots use the opposing team's models and spawns. A map opens with your starting weapons, and the rest of the armory loads in the background. All maps share one armory with the same weapons, sounds and team models.

Rounds have no time limit. cs-sim remembers your sensitivity, bindings, map, skins, loadouts, and export options across restarts. Portable builds share these preferences in `%APPDATA%\cs-sim\settings.sqlite` and import existing preferences on first use.

## Controls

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
| Q or E | Previous weapon |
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

## Movement

**Esc → Movement** picks the physics: CS:GO KZ, CS:GO Comp, Bhop, CS:S or Surf.

The **CS:GO KZTimer** preset uses the settings of the GOKZ KZTimer mode at 128 tick: 6.5 ground acceleration, 100 air acceleration with the 30-unit air wish-speed cap, friction 5 and no stamina. Turning into a strafe on the ground builds a prestrafe toward 276 u/s, and a perfect bhop (a jump on the landing tick) leaves at no more than 380 u/s. Airborne speed is otherwise uncapped. **CS:GO Competitive** uses the Valve defaults: 5.5 acceleration, 12 air acceleration, friction 5.2, a takeoff limit of 1.1 times your weapon's run speed and ladders at 0.78 speed. Its air acceleration steps at 64 Hz, the rate of CS2 and Valve matchmaking, so an air strafe gains what it does there rather than the larger 128-tick amount. It has no stamina, so unlike in the game every bunny hop reaches the full 57 units. A jump that comes down onto the face of a stair riser lands on its tread and keeps its speed, standing in for the clip ramp a Source staircase carries.

Both presets use the CS:GO player: 72 units tall, 54 crouched, eyes at 64 and 46 units, 18-unit steps and an 80 u/s stop speed. A jump peaks at 57 units, and crouching in the air raises your feet 9 units, so jump-then-crouch reaches blocks about 9 units higher than a standing jump. One Source unit is one inch (2.54 cm), the scale CS map packs use, so speeds and heights match the maps exactly. The player is still 25 units wide rather than CS:GO's 32.

**Auto bhop** is on the same page. Realistic pixel surf lets you descend along a wall, and Creative holds your height once you catch the wall. Release the bind to fall normally. Enable **Allow jumping on pixel surfs** for a normal-height jump on a fresh press of your jump bind. Adjust **Jumpbug boost** to change the jumpbug launch speed. It defaults to 0.95× the normal jump impulse. **Esc → Movement → Jump stats** reports your jumps and keeps your best of each kind per map and movement mode.

**Teammate.** Open **Esc → Routes → Teammate runboost** and press **Place under me**: the teammate appears where you stand, with you on their head. Jump in place to let them stand. They run in the placement direction when you land back on them. Jump again to carry their speed. Reset the teammate from the same panel to retry.

**Route calculator.** On the same page, set your starting pose and aim at a clear landing before pausing to mark the finish. Waypoints are optional. **Calculate** searches nearby movement paths. Use **F8** to start or stop the calculated route. **Record run** leaves the take recording after landing so you can finish the clip yourself. Press **End game** in the pause menu when done. Set the start while standing on a waiting teammate to calculate a runboost route.

## Record a take

**F9** starts recording and **End game** in the pause menu finishes it. **F10** saves the last 15 seconds without a recording; the clip starts over after a reset, teleport, map change or saved clip, and **Keep the last 15 seconds** on the **Session** page turns it off. For combat takes in Practice, aim at a clear floor and use **Esc → Practice → Targets → Place at crosshair**. Start recording to enable enemy fire. **File → Back to the game** in the editor takes you back to where you left the game, with the enemies still placed, for another attempt.

Long recordings are split, after about 25 minutes with nine bots and after an hour at most: each full part goes to Recent takes and recording carries on. If the page or the GPU crashes, the app reloads it and writes the event to `crash.log` in its data folder; a GPU reset keeps the recording in progress and the editor autosave.

## Buy menu

Press **B** to open the buy menu. It docks to the side so the weapon in your hands stays visible while you choose. Six category tabs run across the top, each with its number: **Pistols** (**1**), **Heavy** (**2**, shotguns and machine guns), **SMGs** (**3**), **Rifles** (**4**, including snipers), **Knives** (**5**) and **Grenades** (**6**). Click a tab or press its number while the menu is open; a category with nothing to pick hides its tab. The left column lists that category's installed weapons with their silhouettes, and clicking a row equips it. The equipped weapon is marked, and a model still loading shows **Loading…** on its row and equips once its map pack has read it.

On a map cs-sim has made, **More weapons** below the list shows the CS2 knives and grenades that are not there yet. Tick the ones you want, and it says what they take before anything starts. They are made when you are back in the lobby, and then stand in the buy menu like the others.

Equipping a weapon fills the right column with its finishes: the stock entry first, then its CS2 finishes (376 across the 34 guns, named as in CS2). Knives have no finishes yet, and a weapon with none hides the finishes column. Click a finish to wear it on the weapon in hand; the stock row returns it to its authored paint. When the column has 14 or more entries a **Search** field filters it by name. Your pick is saved with your settings and restored the next time that weapon is drawn. The arrow keys move from card to card; Right at the edge of the weapons goes to the finishes, and Left at the edge of the finishes goes back, Enter chooses, and **Esc** backs out to the pause menu.

## Guns

The guns use the numbers from CS2's own weapon file: damage by body part, armour, range falloff, fire rate, inaccuracy and recovery, scope zoom and run speed. Right click scopes, stabs, switches the Glock-18 and FAMAS to bursts, takes the silencer off the USP-S and M4A1-S, or fans the R8.

**Esc → Practice → Shooting** has:

- **Shot accuracy.** **Every shot on the crosshair** (the default) sends every shot of every gun where the crosshair points, also spraying, moving and jumping; recoil still moves the camera and shotgun pellets keep their pattern. **First standing shot exact** does so only for the first shot while standing. **As in the game** has CS2's spread and recoil.
- The AWP kills with any hit, whichever choice is on; that is a rule of this sandbox.
- **Shooting through walls**: every wall, or by material as in CS2.
- **Scope sensitivity ratio**, and **Getting shot slows you down** (off by default).

**Targets** on the same page has the enemies' armour (off, Kevlar, or Kevlar + Helmet), and **Aim assist** its strength, field of view and target. **V** switches the aim assist.

Shots move both the camera and the next shot's aim, and recoil settles after you release fire. New takes capture the adjusted view angles and world-space shot traces for playback. A gunshot trace continues briefly through weapon swaps. The CS scope's crosshair blur spreads as far as the sniper's real error reaches at the current zoom, so it smears wide when running, jumping or at the second zoom, and settles back over about 0.2 s.

Bullets leave the CS2 mark of the surface they hit, with its chunks, dust, splinters or sparks, and cracks in glass. Tracers travel at the speed and frequency of each weapon, hot barrels smoke, and casings land on the floor. Marks and blood on walls stay 45 seconds, in play and in review alike.

## Grenades

Hold a mouse button to pull the pin and let go to throw. The left button throws at full strength, the right button lobs, and both together throw at medium strength. Your running speed carries over, as in CS2.

- **HE** goes off after 1.6 s. It hurts less with distance, behind cover and through a vest, and blows a hole in smoke for a moment.
- **Flashbang** blinds by distance and by where you look. Blinded bots stop aiming and spray or hide.
- **Smoke** fills the space it lands in, lasts 18 s and hides players from bots and from the radar. Bullets and explosions open holes in it, and it puts out fire. A smoke you throw kills an enemy bot it touches in flight; that is a rule of this sandbox.
- **Molotov** burns for 7 s and **incendiary** for 5.5 s, on the floor they reach.
- **Decoy** plays your gun for 15 s and shows as a player on the radar.

In Practice the path of the grenade in your hand is shown while the pin is pulled, and rings mark where your grenades landed. Press **J** to throw the last one again from where you threw it. The path is not drawn while recording. **Esc → Practice → Grenades** changes when the path shows and lets enemies throw grenades in matches (off by default). Everything grenades do is recorded in takes and looks the same in review and export, at any speed. Old takes, made before grenades were recorded, show no grenade effects.

## Maps

- **Ladders** move like CS:GO's: walk into one to climb, look up or down to steer the climb, strafe to slide along it at full speed (looking about 45 degrees off it with W and a strafe key climbs about 1.4 times faster), back off it while standing on the floor to walk away, and jump to push straight off at 270 u/s. Climbing past the top hops you up onto the floor behind it. A ladder without a floor behind its top holds you a little longer, so a late flick, strafe or jump still leaves with its speed. Walking out over the top of a ladder catches it so you can climb down.
- **Breakables.** On Mirage, shoot or knife either vent cover to open the passage. On CS:GO maps, vent covers, windows, shutters and other props that break in the game break here too, with the game's health, material and break sounds. Bullets, knives, grenades and HE blasts damage them. They come back every round, and takes record and replay them. Bots do not plan routes through them. Nuke's rotating doors are open, and its breakable panes and skylights can be shot through.
- **Sites and bots.** The packs carry the map's own bomb sites, hostage areas, buy zones, spawns and place names, which the bots, the radar and the place name use. On maps without bomb sites the bots go for the hostage areas or the middle of the map. On Vertigo, Practice can start on either spawn deck or at A or B.
- **Light on CS:GO maps.** The weapon, hands and bots are lit by the light where they stand: the map's own ambient cubes plus its lamps. The weapon is in the sun only where the world's shadow says so. CS:GO maps are darker than their CS2 versions, because the original game's light is. The picture brightens in dark rooms and darkens in the sun as your eyes adapt, within the limits each map sets, as in the game. The same moment of a take is always equally bright, whether you play it, scrub to it or export it. Takes recorded before 2026-12-22 keep the fixed brightness they were made with. CS2 maps keep one exposure each.

## Screen, crosshair and viewmodel

**Esc → Crosshair and HUD** chooses the HUD (CS:GO, Indicators or Clean; **H** steps through them), the radar, the hold indicators, speed and jump readouts, and the crosshair. Paste a CS2 or `CSGO-` share code, or copy yours in either format; the console command `crosshair <code>` does the same. **Enemies on radar** is When spotted (CS2), When spotted but always in Practice (the default), or Always. Maps with two floors switch to the lower picture. The money you start Practice with is the **Money** value on this page.

**Esc → Viewmodel** has the field of view, the position along X, Y and Z, lateral and vertical bob, bob cycle length, lowering while running and look sway (0 to 4; 1 is about CS:GO's viewmodel lag, and the gun trails behind the turn). Choose **Save custom** to keep your setup and **Load custom** to recall it after trying another preset. The AWP can be the CS2 model, the CS:GO one or your own GLB.

**CS2 gloves** on that page sets each side's hands: **Bare hands**, the side's default (**CT · Hardknuckle** or **T · Fingerless**), or **Hardknuckle + full sleeves**. The glove picker below lists all nine exported CS2 glove layers — Hardknuckle, Fingerless, Sport, Driver, Specialist, Hand Wraps, Moto, Bloodhound and Broken Fang — with their 94 real paint kits plus the two authored defaults. Picking a kit binds its decoded colour and normal maps to the installed first-person layer and saves the choice; changing a team select clears the picker choice and returns control to that side. Without an installed layer the authored hands stay in use.

## Video, sound and performance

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
