# Making a clip

From an open take to a finished video: every part of the editor and every key. Keys are the defaults; **Settings > Keys** changes most of them.

![A frame from the free camera on Nuke](assets/readme/film-camera.jpg)

If you only remember three keys: **Ctrl+K** searches every action by name, **F1** shows the shortcuts, and **Ctrl+Z** takes back the last step.

## A clip in ten steps

1. Open a take (see below) and press **Space** to watch it.
2. Press **]** to jump to the next kill or highlight. In the **Moments** list on the left, press **Clip** beside a kill to make the film just that kill, or **▾** for a clip with a camera already on it.
3. Press **B** on the shot for slow motion, or **F** to freeze it.
4. Press **2** for the free cam and fly to where the shot should start. Press **K** to key the camera.
5. Move the playhead, fly on, press **K** again. Two keys make a path. Press **F3** to play it.
6. Or open **Ready-made moves** in the **Camera** tab and press one, such as **Orbit**. It places the keys for you.
7. Press **T** to cut to your camera and **Shift+V** to cut back to first person.
8. Pick a preset in the **Look** tab and focus with **Shift+F**.
9. Press **P** to see the finished frame.
10. Press **Export** at the top right, choose what to film and press **Render video**.

## Open a take

- **Record one.** **F9** starts a recording in the game. **End game** in the pause menu finishes it and opens the editor. **F10** saves the last 15 seconds as a take without having started a recording.
- After a recording that waits for you, **Tab** opens it and **Backspace** throws it away.
- **Load take** (lobby, pause menu, or **File > Open a take file**) opens a saved `.json` take. A recording and an opened take go straight into the editor.
- **Takes** (at the foot of the left side, in the lobby, or **File > Open a take**) shows all of them with a picture, newest first: click one to open it. The … on a card, or a right click, has rename, save a copy, show in folder and delete. Takes you did not save are kept with their edits too, but only the newest 12. **Ctrl+S**, or **Save a copy** on the card, keeps one for good.

Everything you do in the editor is saved inside the take. **Ctrl+S** saves the take with its edit. When you leave without saving, the take and its edit stay under **Recent**.

**File > Discard take** throws a new recording away. It asks for a second press, and the copy that was kept goes to the Recycle Bin.

## The window

| Part | What it is for |
| --- | --- |
| Menus | File, Edit, View, Timeline, Time, Camera, Scene, Settings, Help |
| Left side | The cameras, the moments of the take, and **Takes** |
| Picture, middle | What the camera sees. Right-click it for a menu |
| Right side | The settings, in four tabs: Camera, Scene, Look and Time |
| **Export**, top right | Makes the video (**Ctrl+E**) |
| Timeline, bottom | One track for each kind of key |
| Bottom line | The last message. Once you go on working, the keys that do something right now, as you have them set |

- Each tab has sections that fold. Click a title to open or close it; the word on the right of a closed one says what it is set to. They stay the way you left them.

| Tab | Sections |
| --- | --- |
| Camera | View, Lens, Keys, Whole path, Ready-made moves, Cuts and split screen, Handheld and feel, Flying and recording, More (the film's cameras, saved views, framing guides, camera for other programs) |
| Scene | People, Things that go off, Sky and light, Weather, Film lights, Show and hide, Weapon in hand, How bodies fall |
| Look | Preset, Motion blur, Colour, Style, Focus, Glow, Lens and grain, Frame and fades, Players and world, On kills, More (copy and even out, special effect) |
| Time | Speed, Freeze and rewind, Length and loop, Markers and highlights, Sound, Versions |

- **Ctrl+K** also finds every setting by its name: it opens the section and points at it.
- Drag the seams between the panels to resize them. **View > Reset panel sizes** puts them back.
- **View > Layouts** has ready-made layouts (Standard, Camera, Timing, Look, Picture only) and saves your own.
- Tracks for speed, shots, lens, roll, cues and actors appear once the film uses them. The **Tracks** button hides or shows tracks. **Alt+click** a track's eye shows only that track. Above the list it says how many are hidden, and keying the camera brings its track back.
- Right-click a track's name or a slider for its menu. **Type a value** on a slider takes an exact number, and a double click resets it.
- The diamond beside a setting puts a key on it at the playhead, so it can change over the film.

## Two kinds of time

The **take** is what was recorded. The **film** is what people will watch: the take with your slow motion, freezes, rewinds and cuts.

- Camera keys, effect keys, markers, the marks and the loop sit on the film.
- Speed, freezes, cuts, actors and cues sit on the take, so they stay on the moment you made them for.

Because of this the camera can keep flying while the world is frozen. When you change the speed, keys you already made move along with their moment.

## Playing and moving around

| Key | Action |
| --- | --- |
| Space or N | Play or pause |
| Left / Right | One tick back or on. With Shift, one second |
| Alt+, / Alt+. | One frame of the video back or on |
| Home / End | Go to the in or out mark |
| [ / ] | Previous or next highlight or kill |
| G, or click the time | Type a time: `1:23.5`, `12.25`, `+1.5`, `-0.25`, or `t1234` for a tick |
| Shift+, / Shift+. | Slower or faster preview, from 0.1x to 8x. This does not change the film |
| F3 | Play Cine: the camera path from its first key, or the whole film when it has cuts |
| Shift+Space | Play Cine from the playhead |
| Ctrl+Space | Play only the selected keys |
| F11 | Clean playback: only the picture. Esc returns |

The mouse wheel over the timeline zooms it around the pointer. Shift+wheel scrolls. **-**, **+** and **Fit** in the transport bar do the same.

## Marks, loop and markers

| Key | Action |
| --- | --- |
| I or Alt+[ | Mark in |
| O or Alt+] | Mark out |
| M | Mark around all the kills |
| J | Mark from the first to the last camera key |
| L | Loop on or off |
| Shift+[ / Shift+] | Loop from here / to here |
| Shift+M | Add a marker |
| Ctrl+Left / Ctrl+Right | Previous or next marker |

The marks say what a video covers, what **Trim to marks** keeps and where some tools work.

### Moments

The **Moments** list on the left has the kills, one by one and as doubles, triples and more. In a take with many kills, chips filter by headshots, flicks, special kills and clutches when the take has them. The **Movement** tab lists runs of bhops, jumpbugs and edgebugs with their top speed.

- Click a moment to go there. **Mark** puts the marks around it. **Clip** makes the film just that part, slower at its last kill or hardest trick. **Slow motion in clips** in the **▾** menu turns that off.
- **▾** makes the clip with a camera on it: in first person, with a frozen orbit, with a whip to the next kill (kills only), or with a camera that runs along. It can also add the clip to the render list and leave your film as it is.
- A clip is one step: **Ctrl+Z** takes it back, and **Whole take** brings the rest back later.

## The Time tab

| Key | Action |
| --- | --- |
| B | Slow motion here |
| F | Freeze here |
| Shift+R | Rewind from here |
| Shift+B | Normal speed here |
| Shift+T | Trim the film to the marks |

- **Speed at the playhead** is a slider from 0.05x to 8x. **To the next key** is Eased, Even ramp, or Jump at the next key.
- **Ready-made speed shapes:**

| Name | What it does |
| --- | --- |
| Dip | Down to 0.1x around this moment and back |
| Snap | Quickly into 0.2x, holds through the shot, quickly out |
| Slam | Nearly stops on the shot, then shoots out faster than life |
| Drift | A long, gentle slide into 0.35x and out |
| Velocity | Fast, slow on the shot, fast again |
| Slow ending | Slows to 0.25x and stays there |

- On the **Speed** track, drag a key sideways to move it and up or down to change its speed.
- **Freeze and rewind** sets how long a freeze lasts, how far and how fast a rewind goes, and the speed it plays at afterwards. **Whole film backwards** turns the film round.
- **Length** has In, Out and Marked length as typed times, **Trim to marks**, **Cut out marks**, **Only the kills**, **Only the movement** and **Whole take**. Nothing is lost: Whole take brings back all you cut.
- **Loop** and **Markers** have the same things as the keys, with names for markers.
- **Sound** sets what the game's sound does in slow motion (slower and lower, normal speed, or silent) and backwards (backwards too, or silent). While the film stands still there is no sound.
- **Versions of this film** keeps up to 12 versions in one take. **New version** copies the film as it is, so you can try another cut without losing this one.

## The Camera tab

### Views

| Key | View |
| --- | --- |
| 1 | First person |
| 2 | Free cam |
| 3 | Follow |
| 4 | Wide |
| 5 | The film, as it cuts between cameras |
| V | Your own camera or the film's |
| X | The next camera |
| Y | Camera monitor: a small picture of what the film shows while you fly |
| ; | Show or hide the camera path in the picture |
| ' | Framing guides |

### Flying

| Key | Action |
| --- | --- |
| Right mouse, held | Look around |
| W A S D | Fly |
| E or Space, Q or Ctrl | Up, down |
| Shift / Alt, held | Fast / slow |
| - / = | Lower or raise the fly speed |
| Mouse wheel | Zoom. **Flying > Mouse wheel** can make it change the fly speed instead |
| Z / C | Roll left or right |
| R | Level the camera |
| H | Look at the player |
| Shift+H | Frame the player head to feet |

While you fly, Shift and Alt only change the speed, so Shift+K still keys the camera. **Glide** makes the camera start and stop softly.

**Walk on the ground** keeps the free cam at eye height: it climbs steps, falls off ledges and stops at walls. Record a flight that way for a handheld shot.

**Aim.** Right-click a place in the picture. **Aim here** turns the picked camera keys to it, or the free cam when no key is picked. **Keep aimed here** makes the camera look at that place all the time.

**Saved views** keeps places of the free cam for each map, for every take on it. **Ctrl+K** finds them by name.

**View > Player's path in the picture** draws where the player goes: blue is slow, red is fast, red dots are kills. You see it in the free cam, Follow and Wide, and renders never include it.

### Keys

| Key | Action |
| --- | --- |
| K or middle mouse | Key the camera at the playhead |
| Shift+K | Key this view as the next key of the path |
| Delete | Delete the selected keys, or the key at the playhead |
| , / . | Previous or next camera key |

- Click a diamond on the timeline to select it. Ctrl adds one, Shift selects a range, and dragging over empty track selects several, also over more than one track.
- Double-click the camera track to key the camera there.
- Drag a diamond to move it in time. It sticks to keys, marks and the playhead; hold Shift to drag freely. **Esc** gives a drag up.
- In the free cam the path is drawn in the picture. Click a key there to go to it, drag it to move it, and right-click it for more. A camera that rides with or circles the player can only be clicked.
- **This key** has the exact numbers: time, place, turn, tilt, roll and lens. `+0.5` and `-=2` change the number that is there. Arrow keys nudge it, with Shift ten times as much.

### What the camera does

**Track player** chooses how a camera relates to somebody in the scene:

| Choice | The camera |
| --- | --- |
| Own path | Flies only by its keys |
| Watch player | Flies by its keys and turns to keep them in view |
| Follow player | Moves along with them |
| Orbit around | Goes round them |
| Out of the eyes | Sees what they see |
| Fixed to the body | Sits on the head, chest, a hand or the hips |

**What it follows** picks who and which body part. It can also be a grenade the player threw, which the camera follows until it goes off, or a place in the map that you click. Choosing another person or body part keeps the picture of every key. A grenade or a place turns every key to it.

### The path

- **Between keys** is Eased curve, One smooth curve, Straight lines, or Stop at every key.
- **Length** sets how long the path takes. **Fit to marks** stretches it over the marked part.
- **Even speed** makes the camera fly at one speed. **Reverse** flies it the other way.
- **Ease the ends** starts and stops softly. **Ease every key** does so at each key.
- **Timing to the next key** has curves for one stretch, with handles to drag.
- **Focal length and roll** has buttons from 14 to 135 mm, and takes `35mm` or degrees. Its diamonds put the lens and the roll on tracks of their own.
- **Lens** has the field of view. **Handheld and feel** has **Handheld**: Off, Subtle, Floaty, Action or Bodycam, with the amount and pace under it.
- Takes filmed before the new camera motion keep their old motion. **Use the new motion** switches one over.

### Feel

These change how the view feels without changing the take: **Smooth aim** takes out small corrections, **View recoil** sets how much recoil shows, **Strafe lean** rolls into strafes, **Hand shake** holds the first-person view in the hands, and **Shot shake** jolts a camera near somebody shooting.

### Framing guides

Thirds, centre, safe areas, diagonals, and a gate that shows how the picture would be cut to another shape. Renders never include them.

## Moves, cuts and recording (Camera tab)

| Key | Action |
| --- | --- |
| T | Cut to this camera here |
| Shift+V | Cut to first person here |
| Ctrl+[ / Ctrl+] | Previous or next cut |
| U | Record a flight |

### Ready-made moves

Choose who it goes around, the side, the size and the length, then press a move. The side **Best clear view** looks for a place the map does not block. What you get is ordinary keys, so you can change them.

| Move | What it does |
| --- | --- |
| Orbit | Circles around the subject |
| Push in | Moves in on the subject |
| Pull out | Starts close and moves away |
| Crane up / Crane down | Rises over the subject, or comes down to eye level |
| Track beside | Runs along beside the subject |
| Dolly zoom | The player stays the same size while the world bends |
| Rise away | Flies up and away, for an ending |
| Reveal | Slides out from behind cover |
| Whip | Swings fast onto the subject |
| Out of the eyes / Into the eyes | Leaves first person, or flies into it |
| Frozen orbit | Stops the take and goes round the moment |

**Cut to it and back** makes the film show the move while it runs.

Not the right one? Press another move straight away and it takes the place of the last one. Once you changed something or moved the playhead off it, the next move is one more. On the cut where a move ends (**Ctrl+]**), the next move follows it. **Replay the move** plays just that move.

### Cuts

- A film can have several cameras. **More > Cameras** in the Camera tab has **New**, **Duplicate** and **Remove**. **K** keys the camera you have chosen.
- **Cut here** shows the chosen camera from the playhead on. Cuts sit on the **Shots** track, where you can drag, copy and delete them.
- **Glide in** flies over from the shot before instead of cutting.
- **Split screen** shows two to four cameras at once for the length of a shot, side by side, stacked or in a grid.
- **Remove cut** lets the shot before go on.

### Recording and reusing camera moves

- **Record a flight** plays the film while you fly, and turns your flight into a path of a few keys. **Smoothing** can still be changed afterwards.
- **First person as a path** copies what the player saw into a camera you can edit.
- **Saved moves** keeps a path for any take, either around the player or on the same spot of the map. With **Cut to it and back** on, the film cuts to it and back like a ready-made move.
- **Camera for other programs** exports the camera as a script for Blender (`.py`) or After Effects (`.jsx`), a table (`.csv`) or a Strafe camera (`.json`). Tables and Strafe cameras can be imported again. The two scripts have not been tried in those programs yet, so check the first one you use.

## People and things that go off (Scene tab)

These sections decide who is in the scene and what they do. The recording itself is never changed.

| Key | Action |
| --- | --- |
| Shift+N | Add an actor where you click |
| Shift+L | Play along as an actor |
| Shift+X | Place the last cue again |

- **People** lists everybody. Pick a person to move, turn, hide or rename them, or to change their team, weapon and who they look at. Drag the handles in the picture. **Reset** makes a recorded person as recorded again.
- **Duplicate** makes somebody who does the same.
- **Play along** puts you in the scene at the playhead, with three seconds to get ready. **F9** ends it and **Enter** starts again. What you did becomes an actor. The others are pictures of the recording: they do not react, and bullets go through them.
- **Import a take** adds the player, or everybody, from another take on the same map.
- **Clips** are pieces of recorded movement. On an actor's track, drag a clip to move it, drag an end to trim it, and hold **Alt** at an end to stretch it. Right-click to split, freeze, turn it backwards or change its speed.
- **Draw a route** makes an actor run, walk or crouch through the points you click. A point can also have a wait.
- **Things that go off** places an explosion, smoke, fire, a flashbang, gunshots, a sound or a **light flash** at the playhead, where you click. A light flash has a colour, brightness, length and reach. It uses one of the four film lights that is off, and says so when none is left. Gunshots can come from somebody in the scene. They sit on the **Cues** track.

Limits: 16 actors besides the recorded people, 200 cues, and 3 minutes for one clip. The kill list and the kill feed show only the recorded player's kills. A flashbang cue lights the scene but does not blind the first-person picture.

## The Look tab

![Motion blur on Train](assets/readme/train-blur.jpg)

The look shows in the editor, in still frames and in the video. The game itself keeps the map's normal light.

- **Presets** start a look: Night, Dusk, Overcast, Rainstorm, Snowfall, Heavy fog, Cinematic, Vivid, CS:GO classic, Noir, Golden hour, Aurora night, Toxic, Neon dusk, Noir, one colour, Dream, VHS tape, Cel shade, White world and Grey world. **Map default** goes back.
- **Save and share** keeps your own presets and moves them between takes and computers as files.
- The sliders cover colour, glow (halation, flare, streak) and the lens (fringe, distortion, vignette, sharpness, grain). Light and weather are in the Scene tab.
- **Letterbox** adds black bars at 1.85:1, 2:1 or 2.39:1. **Motion blur** has its own section near the top and blurs with the camera.

**Focus**

- Press **Shift+F** and click what should be sharp: a player or a place.
- **Focus on** can follow the player, anybody in the scene, the gun, or a distance.
- When the person in focus is dead, the message says so: the focus follows the body on the ground.
- **Key focus**, move on, focus on something else and key it again: the focus moves from one to the other.
- **F-stop** blurs like a real lens. A low number and a long lens blur more.
- **Focus aid** colours what is near and far, or the sharp edges. It only shows in the editor.

**Copy and even out**

- **Copy look** and **Paste look** carry a look to another moment or take.
- **Even out the marked part** steadies the brightness when a take goes from dark to light.

## Styles, players and kills (Look tab)

| Part | What is in it |
| --- | --- |
| Style | One colour on grey, cel shading, outlines, dream, VHS |
| Fade and brightness | **Fade in here**, **Fade out here** |
| Players and world | Highlight players, grey or dark world, paint the map or the sky, players through walls, **Green screen** |
| On kills | A flash, a wave over the map, a zoom, a shake, or lightning with each kill, only headshots, or only the last one |
| Lens and grain | Rain on the lens, and flares, grain and dust in one press |
| Special effect | Heat view, halftone print, or a ripple on kills |

**World as it is** turns the changes to players and world off again. **Show and hide**, in the Scene tab, hides any player, the gun in hand, or shots and blood; **Show only** keeps one player.

## Light and weather (Scene tab)

- **Sky** and the light colours: sun, ambient and fog.
- **Sun**: drag it on the pad, or use Left, Front, Right, Behind and Aim. **Morning** and **Sunset** also warm the light, and **Daylight** makes it white. **Direction** and **Height** place the sun with sliders and can be keyed. **Reset sun** goes back to the map's own sun.
- **Atmosphere**: height fog, light shafts and ambient occlusion. **Reflections**: glossy floors, wet ground and puddles. They only show what is in the picture.
- **Weather**: rain, snow, dust and lightning. Rain, snow and lightning run on the take's time, so slow motion slows them and the lightning strikes at the same moments in every render.
- **Film lights**: up to four. Click where one goes, or put it at the camera. Set brightness, colour, reach and cone, let it move with the camera or the player, and key it. They light the map and the players, not the gun in your hand, and something outside the picture casts no shadow.
- **Sun over time**: set the hour, or sweep the sun over the marked part.
- **How bodies fall** in this take (Stock, Heavy, Launch, Moon, Slow-mo, or your own numbers).

## Weapon in hand (Scene tab)

- **Own viewmodel for this take** gives the clip its own field of view, position, bob and sway, whatever your game settings are.
- **Skins** needs weapon finishes, which the set-up does not make. Without them the weapons keep their stock look.

## Select, copy and undo

| Key | Action |
| --- | --- |
| Ctrl+Z | Undo |
| Ctrl+Shift+Z or Ctrl+Y | Redo |
| \ | History: click any step to go back to it |
| Ctrl+A | Select all keys |
| Ctrl+C / Ctrl+V | Copy keys, paste them at the playhead |
| Ctrl+D | Duplicate keys at the playhead |
| Alt+Left / Alt+Right | Nudge the selected keys one tick |
| Delete | Delete the selected keys |
| Esc | Give up a drag |

## Graph Editor

**Shift+F3** shows the keyed settings as curves. Drag a key to change its time and value, and drag its handles to change how it moves. Hold **Alt** to move one handle on its own. Double-click a curve to add a key. The wheel zooms the value axis.

Its **Camera** tab shows where the camera is, how it turns, its lens and how fast it flies. Drag a key up and down for its value, or sideways for its time. Click a name to see only that line.

| Key, in the graph | Action |
| --- | --- |
| F9 | Easy Ease |
| Shift+F9 | Easy Ease In |
| Ctrl+Shift+F9 | Easy Ease Out |
| Delete or Backspace | Delete the selected keys |

## Export

| Key | Action |
| --- | --- |
| P | Preview the finished frame |
| Shift+G | Save a clean frame, without overlays |

**Export** at the top right (**Ctrl+E**) opens the page in place of the tabs; the arrow beside its title goes back.

1. **What to film**: In to out, Whole film, Camera path, or Loop, each with its length. The timeline shows the choice as a coloured band and darkens the rest. **Camera path** is filmed through its camera, also while you fly yourself. Moving the marks makes them the range again.
2. **Preset** sets everything at once: YouTube 1080p60, Shorts / TikTok 9:16, Frag movie, Cinematic 24 fps, Discord under 10 MB, 4K60, or one of three bhop and movement presets. **Size** goes from 720p to 4K and **Frame rate** from 24 to 480; **Custom** takes a typed size or rate. **Shape** is 16:9, 21:9, 4:3, 1:1, 4:5 or 9:16. When the video is narrower than the picture, a frame in the picture shows what stays in. **Quality** can aim for a file under 10 or 50 MB.
3. Press **Render video**. The line above it says what comes out, or why it cannot. When memory is low it offers one lower setting. The taskbar shows how far it is, and a silent notification says when it is done if another window is in front.

The rest is folded away under it.

**File** (under **More**): **Save as** picks the format.

| Format | Use it for |
| --- | --- |
| MP4 video | Sharing. At most 15 minutes |
| PNG frames | Editing elsewhere: a folder of numbered pictures, the sound, and `timing.json` with the time and camera of every frame |
| ProRes 422 HQ, DNxHR HQ, H.265 10-bit | Editing programs. These need ffmpeg on this computer; **Find ffmpeg…** points to it |

**Blur and fades**

- **Frame blending** averages 4 to 32 moments into each frame for smooth motion blur. It replaces the **Motion blur** of the Look tab in that video, and more moments take longer to render. **Shutter** sets how much of the frame it covers: 360° is the smoothest, 180° is crisper. A blended frame never reaches over a cut.
- **Supersampling** draws larger and scales down for cleaner edges. It takes longer.
- **Fade in** and **Fade out** fade picture and sound from and to black.
- **More > Whole video speed** plays the whole video slower or faster, from 0.1x to 2x. The film's own slow motion is in the Time tab.

**HUD, overlays and sound**: **Player HUD in first person** puts the HUD you play with (CS:GO, Indicators or Clean) into the video as it was at that moment, with your crosshair. **Hold buttons (eb, jb, px)** shows the game's own eb, jb, ej and px while you hold those buttons, also from a free camera. Takes from before these were recorded leave out what they do not know, and a line under the checkbox says so. Also there: game sound, speed counter, key overlay, take-off speed and distance of a jump, crosshair, kill feed. **Overlay place** (under the middle, bottom, or lower left corner) and **Overlay size** are for the speed counter, the keys, the hold buttons and the jump, and **Colour the speed and hits** is for the speed counter and the hold buttons. The crosshair is your own and shows only in first person, not while scoped. You can also hide the weapon in first person, or show the players through walls with **Bot ESP in replay**.

**Extra layers** (under **More**) save a clean map without players, a player matte, depth or normals beside the video. Each one renders the clip once more.

**Stills.** **Frame** saves the picture at the playhead, up to four times as large. **Copy frame** puts it on the clipboard. **Thumbnail layers** saves the frame, the players cut out, the map without them, the matte and the depth.

**Render list.** **Add this film** puts the film on the list as it is now, with its settings. Add films from other takes and maps too. **Render each** makes a file for each; **Render as one** joins them in one video, with a cut, through black or with a white flash. The list is still there the next time you start, and **Open** puts a film back on to work on.

**Where files go.** `Videos\cs-sim`, unless you choose another folder under **Name and folder**. **Save without asking** in the editor's settings skips the save dialog. **File name** sets the name; left empty, it says the map, the kills or the movement, and the day. A number is added when the name is taken. **Make a folder for each video**, there too, puts every video in a new folder with its name, together with its look file and layers. After a render, the buttons beside **Frame** play the video or open its folder. Before a render the page checks that there is room on the disk.

## Settings

**Settings > General** has the editor size, accent colour, camera label, animations and saving without asking. **Settings > Keys** searches every action, changes its key, says which action lost that key, and resets one or all of them. Side mouse buttons can be bound too.

These keys are fixed: Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, Ctrl+S, Ctrl+K, Ctrl+Space, F1, Alt+[ and Alt+].

## When something is not as expected

- **The camera does not move in playback.** You are looking through your own camera. Press **5** or **V** for the film's.
- **A key vanished from the end.** Pasting leaves out keys past the end of the film.
- **The film is shorter than the take.** Something was trimmed. **Length and loop > Whole take** in the Time tab brings it back.
- **The depth of field is gone while motion blur is on.** The simple blur gives way to motion blur. Focus on a person or set an f-stop, and both work together.
- **The render button is grey.** The page says why just above it: no range, no disk space, or a format that needs ffmpeg.
