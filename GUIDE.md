# Making a clip

From an open take to a finished video: every part of the editor and every key. Keys are the defaults; **Settings > Keyboard** changes most of them.

![A frame from the free camera on Nuke](assets/readme/film-camera.jpg)

If you only remember three keys: **Ctrl+K** searches every action and setting, **F1** shows the shortcuts, and **Ctrl+Z** takes back the last step.

## A clip in ten steps

1. Open a take (see below) and press **Space** to watch it.
2. Press **]** to jump to the next kill or highlight. In the **Highlights** list on the left, press **Clip** beside a kill to trim the video to just that kill, or **▾** for a clip with a camera already on it.
3. Press **B** on the shot for slow motion, or **F** to freeze it.
4. Press **2** for the free cam and fly to where the shot should start. Press **K** to add a camera keyframe.
5. Move the playhead, fly on, press **K** again. Two keyframes make a path. Press **F3** to play it.
6. Or open **Camera moves** in the **Camera** tab, choose one, such as **Orbit**, and press **Add move**. It adds the keyframes for you.
7. Press **T** to cut to your camera and **Shift+V** to cut back to first person.
8. Pick a preset in the **Look** tab and focus with **Shift+F**.
9. Press **P** to see the finished frame.
10. Press **Export** at the top right, choose the range and press **Render video**.

## Open a take

- **Record one.** **F9** starts a recording in the game. Press **F9** again to save it and keep playing. Press **Tab** while the prompt is visible or choose **Esc ? Open take** to open the editor. **F10** saves the last 15 seconds as a take without having started a recording.
- After a recording that waits for you, **Tab** opens it and **Backspace** throws it away.
- **Load take** (lobby, pause menu, or **File > Open a take file**) opens a saved `.json` take. A recording and an opened take go straight into the editor.
- **Takes** (at the foot of the left side, in the lobby, or **File > Open a take**) shows all of them with a picture, newest first: click one to open it. The … on a card, or a right click, has rename, save a copy, show in folder and delete. Takes you did not save are kept with their edits too, but only the newest 12. **Ctrl+S**, or **Save a copy** on the card, keeps one for good.

Everything you do in the editor is saved inside the take. **Ctrl+S** saves the take with its edit. When you leave without saving, the take and its edit stay under **Recent**.

**File > Discard take** throws a new recording away. It asks for a second press, and the copy that was kept goes to the Recycle Bin.

## The window

| Part | What it is for |
| --- | --- |
| Menus | File, Edit, View, Playback, Time, Camera, Scene, Settings, Help |
| Left side | The cameras, the highlights of the take, and **Takes** |
| Picture, middle | What the camera sees. Right-click it for a menu |
| Right side | The settings, in five tabs: Camera, Scene, HUD, Look and Time, with **Search settings** above them |
| **Export**, top right | Makes the video (**Ctrl+E**) |
| Timeline, bottom | One track for each kind of keyframe |
| Bottom line | The last message. Once you go on working, the keys that do something right now, as you have them set |

- Each tab shows its main settings first and keeps the rest in sections that fold. Click a title to open or close it; the word on the right of a closed one says what it is set to. They are all closed when you open the editor.

| Tab | Always in view | Sections |
| --- | --- | --- |
| Camera | Lens, Flight, Path, Actor, Handheld | Camera path (once there are keyframes), Camera moves, Free cam |
| Scene | | Players, Effects, Sky and lighting, Weather, Visibility, Viewmodel |
| HUD | Full HUD, kill feed, crosshair, speed, key hints, jump stats, weapon, Bot ESP | |
| Look | Preset, Motion blur, Colour, Auto exposure | Depth of field, Bloom and lens, Letterbox and fades, Stylize, Kill effects, Saved looks |
| Time | Speed, Slow motion, Sound | Freeze and rewind, Cuts, Versions |

- **Search settings** finds a setting by its name or by another word for it: "slow motion", "dof" and "killfeed" all work. Press **Enter** or click a result to open its section. **Ctrl+K** finds settings and actions together.
- Drag the seams between the panels to resize them. **View > Reset panel sizes** puts them back.
- **View > Layouts** has ready-made layouts (Standard, Camera, Timing, Look, Viewport only) and saves your own.
- Tracks for speed, cuts, lens, roll, effects and actors appear once the video uses them. The **Tracks** button hides or shows tracks. **Alt+click** a track's eye shows only that track. Above the list it says how many are hidden, and adding a camera keyframe brings its track back.
- Right-click a track's name or a slider for its menu. **Enter value…** on a slider takes an exact number, and a double click resets it.
- The diamond beside a setting adds a keyframe at the playhead, so it can change over the video.

## Two kinds of time

The **take** is what was recorded. The **video** is what people will watch: the take with your slow motion, freezes, rewinds and cuts.

- Camera keyframes, look keyframes, markers, Mark in, Mark out and the loop sit on the video.
- Speed, freezes, cuts, actors and effects sit on the take, so they stay on the moment you made them for.

Because of this the camera can keep flying while the world is frozen. When you change the speed, keyframes you already made move along with their moment.

## Playing and moving around

| Key | Action |
| --- | --- |
| Space or N | Play or pause |
| Left / Right | One tick back or on. With Shift, one second |
| Alt+, / Alt+. | One frame of the video back or on |
| Home / End | Go to the in or out mark |
| [ / ] | Previous or next highlight or kill |
| G, or click the time | Type a time: `1:23.5`, `12.25`, `+1.5`, `-0.25`, or `t1234` for a tick |
| Shift+, / Shift+. | Slower or faster playback, from 0.1x to 8x. This does not change the video |
| F3 | Play the camera path from its first keyframe, or the whole video when it has cuts |
| Shift+Space | Play the camera path from the playhead |
| Ctrl+Space | Play only the selected keyframes |
| F11 | Full screen playback: only the picture. Esc returns |

The mouse wheel over the timeline zooms it around the pointer. Shift+wheel scrolls. **-**, **+** and **Fit** in the transport bar do the same.

## In and out, loop and markers

| Key | Action |
| --- | --- |
| I or Alt+[ | Mark in |
| O or Alt+] | Mark out |
| M | Set in and out to the kills |
| J | Set in and out to the camera path |
| L | Loop on or off |
| Shift+[ / Shift+] | Set the loop's start / end |
| Shift+M | Add a marker. Drag it on the timeline to move it, right-click it to rename or remove it |
| Ctrl+Left / Ctrl+Right | Previous or next marker |

Mark in and Mark out say what a video covers, what **Trim to in/out** keeps and where some tools work.

### Highlights

The **Highlights** list on the left has the kills, one by one and as doubles, triples and more. In a take with many kills, chips filter by headshots, flicks, trick shots and clutches when the take has them. The **Movement** tab lists runs of bhops, jumpbugs and edgebugs with their top speed.

- Click a highlight to go there. **Mark** sets in and out around it. **Clip** trims the video to just that part, slower at its last kill or hardest trick. **Slow motion in clips** in the **▾** menu turns that off.
- **▾** makes the clip with a camera on it: in first person, with a frozen orbit, with a whip pan to the next kill (kills only), or with a camera that runs along. It can also add the clip to the render queue and leave your video as it is.
- A clip is one step: **Ctrl+Z** takes it back, and **Time > Restore full take** brings the rest back later.

## The Time tab

| Key | Action |
| --- | --- |
| B | Slow motion |
| F | Freeze frame |
| Shift+R | Rewind |
| Shift+B | Reset speed |
| Shift+T | Trim to in/out |

- **Speed** is a slider from 0.05x to 8x for the playhead. **Easing** to the next keyframe is Smooth, Linear or Hold.
- **Slow motion** has presets:

| Name | What it does |
| --- | --- |
| Dip | Down to 0.1x around this moment and back |
| Snap | Quickly into 0.2x, holds through the shot, quickly out |
| Slam | Nearly stops on the shot, then shoots out faster than life |
| Drift | A long, gentle slide into 0.35x and out |
| Speed ramp | Fast, slow on the shot, fast again |
| Slow to the end | Slows to 0.25x and stays there |

- On the **Speed** track, drag a keyframe sideways to move it and up or down to change its speed.
- **Freeze and rewind** sets how long a freeze lasts, how far and how fast a rewind goes, and the speed it plays at afterwards. **Reverse video** plays the whole video backwards.
- The **Time** menu has **Trim to in/out**, **Cut in to out**, **Keep only kills**, **Keep only movement** and **Restore full take**. Nothing is lost: Restore full take brings back all you cut.
- **Slow motion sound** is Slowed (slower and lower), Normal or Silent. **Reverse sound** is Reversed or Silent. There is no sound during a freeze.
- **Versions** keeps up to 12 versions of the video in one take. **New version** copies it as it is, so you can try another cut without losing this one.

## The Camera tab

### Views

| Key | View |
| --- | --- |
| 1 | First person |
| 2 | Free cam |
| 3 | Third person |
| 4 | Wide |
| 5 | Camera path, with the cuts between cameras |
| V | Camera path on or off |
| X | The next camera |
| Y | Camera monitor: a small picture of what the video shows while you fly |
| ; | Show or hide the camera path in the picture |
| ' | Guides |

### Free cam

| Key | Action |
| --- | --- |
| Right mouse, held | Look around |
| W A S D | Fly |
| E or Space, Q or Ctrl | Up, down |
| Shift / Alt, held | Fast / slow |
| - / = | Lower or raise the fly speed |
| Mouse wheel | Zoom. **Free cam > Mouse wheel** can make it change the fly speed instead |
| Z / C | Roll left or right |
| R | Reset the roll |
| H | Aim at the player |
| Shift+H | Frame the player head to feet |

While you fly, Shift and Alt only change the speed, so Shift+K still adds a camera keyframe. **Smoothing** makes the camera start and stop softly.

**Walk mode** keeps the free cam at eye height: it climbs steps, falls off ledges and stops at walls. Record the camera that way for a handheld shot.

**Aim.** Right-click a position in the picture. **Aim camera here** turns the selected camera keyframes to it, or the free cam when none is selected. **Set as camera target** makes the camera look at that position all the time.

**Saved positions** keeps places of the free cam for each map, for every take on it. **Ctrl+K** finds them by name.

**View > Show player path** draws where the player goes: blue is slow, red is fast, red dots are kills. You see it in the free cam, Third person and Wide, and renders never include it.

### Keyframes

| Key | Action |
| --- | --- |
| K or middle mouse | Add a camera keyframe at the playhead |
| Shift+K | Add a camera keyframe after the last one |
| Delete | Delete the selected keyframes, or the one at the playhead |
| , / . | Previous or next camera keyframe |

- Click a diamond on the timeline to select it. Ctrl adds one, Shift selects a range, and dragging over empty track selects several, also over more than one track.
- Double-click the camera track to add a keyframe there.
- Drag a diamond to move it in time. It snaps to keyframes, in and out and the playhead; hold Shift to drag freely. **Esc** cancels a drag.
- In the free cam the path is drawn in the picture. Click a keyframe there to go to it, drag it to move it, and right-click it for its menu. With a camera attached to a player or orbiting one, keyframes can only be clicked.
- **Selected keyframe** has the exact numbers: time, position, yaw, pitch, roll and focal length. `+0.5` and `-=2` change the number that is there. Arrow keys nudge it, with Shift ten times as much.

### Follow

**Mode**, under Actor in the Camera tab, chooses how a camera relates to somebody in the scene:

| Choice | The camera |
| --- | --- |
| Off | Flies only by its keyframes |
| Watch | Flies by its keyframes and turns to keep them in view |
| Follow | Moves along with them |
| Orbit | Goes round them |
| Eyes | Sees what they see |
| Mount | Sits on the head, chest, a hand or the hips |

**Target** picks who and which body part. It can also be a grenade the player threw, which the camera follows until it goes off, or a position on the map that you click. Choosing another person or body part keeps the picture of every keyframe. A grenade or a position turns every keyframe to it.

### Camera path

- **Interpolation** is Smooth, eased, Smooth, Linear, or Stop at keys.
- **Duration** sets how long the path takes. **Fit to in/out** stretches it from in to out.
- **Even speed** makes the camera fly at one speed. **Reverse** flies it the other way.
- **Ease ends** starts and stops softly. **Ease all** does so at each keyframe. **No easing** removes it.
- **Easing curve**, under Camera path, has curves for one stretch, with handles to drag.
- **Lens** has the field of view and the roll. Right-click **Field of view** for lenses from 14 to 135 mm, or **Enter value…** to type `35mm` or degrees. The diamonds put the lens and the roll on tracks of their own.
- **Handheld** has a **Shake preset**: Off, Subtle, Floaty, Action or Bodycam, with the amount and speed beside it.
- Takes from before the new camera interpolation keep the old one. **Use new interpolation** switches one over.

### First person

**First person**, under Viewmodel in the Scene tab, changes the view without changing the take: **Aim smoothing** takes out small corrections, **View recoil** sets how much recoil shows, **Strafe roll** rolls into strafes, **First person shake** adds handheld shake, and **Gunshot shake** shakes a camera near somebody shooting.

### Guides

Thirds, centre, safe areas, diagonals, and the edges of another aspect ratio. They are under Letterbox and fades in the Look tab and in the View menu. Renders never include them.

## Moves, cuts and recording

| Key | Action |
| --- | --- |
| T | Cut to this camera |
| Shift+V | Cut to first person |
| Ctrl+[ / Ctrl+] | Previous or next cut |
| U | Record camera |

### Camera moves

In the Camera tab, choose the **Move**, **Target**, **Side**, **Distance**, **Duration** and **Lens**, then press **Add move**. The side **Automatic** looks for a place the map does not block. What you get is ordinary keyframes, so you can change them.

| Move | What it does |
| --- | --- |
| Orbit | Circles around the subject |
| Push in | Moves in on the subject |
| Pull out | Starts close and moves away |
| Crane up / Crane down | Rises over the subject, or comes down to eye level |
| Tracking shot | Runs along beside the subject |
| Dolly zoom | The player stays the same size while the world bends |
| Fly away | Flies up and away, for an ending |
| Reveal | Slides out from behind cover |
| Whip pan | Swings fast onto the subject |
| First to third / Third to first | Leaves first person, or flies into it |
| Frozen orbit | Freezes the take and circles around the player |

**Cut to this camera** makes the video show the move while it runs.

Not the right one? Choose another and press **Add move** straight away, and it takes the place of the last one. Once you changed something or moved the playhead off it, the next move is one more. On the cut where a move ends (**Ctrl+]**), the next move follows it. **Play move** plays just that move.

### Cuts

- A video can have several cameras, listed on the left. **+** adds one, and a right click on a camera has **Duplicate** and **Remove**. **K** adds a keyframe to the camera you have chosen.
- **Add cut**, under Cuts in the Time tab, shows the chosen camera from the playhead on. Cuts sit on the **Cuts** track, where you can drag, copy and delete them.
- **Blend** moves over from the last camera instead of cutting.
- **Split screen** shows two to four cameras at once until the next cut, side by side, stacked or in a grid.
- **Remove cut** lets the camera before it go on.

### Recording and reusing camera moves

- **Record camera**, in the Free cam section, plays the video while you fly, and turns your flight into a path of a few keyframes. **Recording smoothing** can still be changed afterwards.
- **Convert first person to path** copies what the player saw into a camera you can edit.
- **Saved**, under Camera moves, keeps a path for any take, either around the player or at the same position on the map. With **Cut to this camera** on, the video cuts to it and back like a preset.
- **Import / export camera**, on the Export page (**Export camera…** and **Import camera…** in the File menu), exports the camera as a script for Blender (`.py`) or After Effects (`.jsx`), a table (`.csv`) or a cs-sim camera (`.json`). Tables and cs-sim cameras can be imported again. The two scripts have not been tried in those programs yet, so check the first one you use.

## Players and effects (Scene tab)

These sections decide who is in the scene and what they do. The recording itself is never changed.

| Key | Action |
| --- | --- |
| Shift+N | Add an actor where you click |
| Shift+L | Record an actor |
| Shift+X | Repeat the last effect |

- **Players** lists everybody. Pick a person to move, turn, hide or rename them, or to change their team, weapon and who they look at. Drag the handles in the picture. **Reset** makes a recorded person as recorded again.
- **Duplicate** makes somebody who does the same.
- **Record actor** puts you in the scene at the playhead, with three seconds to get ready. **F9** ends it and **Enter** starts again. What you did becomes an actor. The others are pictures of the recording: they do not react, and bullets go through them.
- **Import take** adds the player, or everybody, from another take on the same map.
- **Clips** are pieces of recorded movement. On an actor's track, drag a clip to move it, drag an end to trim it, and hold **Alt** at an end to stretch it. Right-click to split, freeze, reverse it or change its speed.
- **Draw route** makes an actor run, walk or crouch through the points you click. A point can also have a wait.
- **Effects** places an explosion, smoke, fire, a flashbang, gunshots, a sound or a **light flash** at the playhead, where you click. A light flash has a colour, brightness, duration and range. It uses one of the four lights that is off, and says so when none is left. Gunshots can come from somebody in the scene. They sit on the **Effects** track.

Limits: 16 actors besides the recorded people, 200 effects, and 3 minutes for one clip. The kill list and the kill feed show only the recorded player's kills. A flashbang lights the scene but does not blind the first-person picture.

## The HUD tab

What is on here shows in the picture while you edit, and in the video.

| Setting | What it shows |
| --- | --- |
| Full HUD | The HUD you play with (CS:GO, Indicators or Clean) as it was at that moment, with your crosshair. First person only |
| Kill feed | The kills, top right |
| Crosshair | Your own crosshair, in first person and not while scoped |
| Speed | The speed of the player |
| Key hints (EB, JB, PX) | The game's own eb, jb, ej and px while you hold those buttons, also from a free camera |
| Jump stats | Take-off speed and distance of the last jump |
| Viewmodel | The weapon in first person. **Visibility** in the Scene tab has a Viewmodel switch too, which is saved with the take and can have keyframes. It shows only while both are on, and a line under a switch says when the other one is off |
| Bot ESP | The players through walls |

**Position** (below the crosshair, bottom, or bottom left), **Size** and **Speed colours** are for the speed, the key hints and the jump stats, and appear when one of them is on. Takes from before the HUD was recorded leave out what they do not know, and a line under the checkbox says so.

## The Look tab

![Motion blur on Train](assets/readme/train-blur.jpg)

The look shows in the editor, in still frames and in the video. The game itself keeps the map's normal light.

- **Presets** start a look: Night, Dusk, Overcast, Rainstorm, Snowfall, Heavy fog, Cinematic, Vivid, CS:GO classic, Noir, Golden hour, Aurora night, Toxic, Neon dusk, Red noir, Dream, VHS, Cel shading, White world and Grey world. **Map default** goes back.
- **Save**, under Saved looks, keeps your own presets. **Export…** and **Import…** move them between takes and computers as files.
- **Copy look** and **Paste look** carry a look to another moment or take.
- The sliders cover colour, bloom and flares, and the lens (chromatic aberration, distortion, vignette, sharpness, grain). **Exposure** is under Colour. Light and weather are in the Scene tab.
- **Letterbox** adds black bars at 1.85:1, 2:1 or 2.39:1. **Motion blur** is near the top and blurs with the camera.

**Depth of field**

- Press **Shift+F** and click a player or position to focus.
- **Focus on** can follow the player, anybody in the scene, the gun, or a distance.
- When the person in focus is dead, the message says so: the focus follows the body on the ground.
- **Add keyframe**, move on, focus on something else and add another: the focus moves from one to the other.
- **F-stop** blurs like a real lens. A low number and a long lens blur more.
- **Focus aid** has **Depth colours** (near red, far blue) and **Focus peaking** (sharp edges green). It only shows in the editor.

**Auto exposure**, under Colour, steadies the brightness from in to out when a take goes from dark to light.

## Stylize, X-ray and kill effects

| Part | What is in it |
| --- | --- |
| Stylize | Selective colour, cel shading, outlines, dream, VHS, and special effects: heat view, halftone print, or a ripple on kills |
| Letterbox and fades | Black bars, **Add fade in**, **Add fade out**, guides |
| X-ray and green screen, under Visibility in the Scene tab | Highlight players, X-ray, grey or dark map, solid map or sky colour, **Green screen** |
| Kill effects | A flash, a shockwave over the map, a zoom, a shake, or lightning with each kill, only headshots, or only the last one |
| Bloom and lens | Lens rain and grain presets |

**Reset** in X-ray and green screen turns those changes off again. **Visibility**, in the Scene tab, hides any player, the viewmodel, or tracers and blood; **Show only** keeps one player.

## Light and weather (Scene tab)

- **Sky** and the light colours: sun and ambient.
- **Sun**: drag it on the pad, or use Left, Front, Right, Behind and Aim. **Morning** and **Sunset** also warm the light, and **Daylight** makes it white. **Sun direction** and **Sun height** place the sun with sliders and can have keyframes. **Reset sun** goes back to the map's own sun.
- **Fog and shadows**: ground fog, light shafts and ambient occlusion. **Reflections**: glossy floors, wet ground and puddles. They only show what is in the picture.
- **Weather**: fog and its colour, rain, snow, dust and lightning. Rain, snow and lightning run on the take's time, so slow motion slows them and the lightning strikes at the same moments in every render.
- **Lights**, under Sky and lighting: up to four. Click where one goes, or put it at the camera. Set brightness, colour, range and cone angle, attach it to the camera or the player, and add keyframes. They light the map and the players, not the gun in your hand, and something outside the picture casts no shadow.
- **Time of day**: set the hour, or add a time lapse from in to out.
- **Ragdolls**, under Players, in this take (Default, Heavy, Launch, Moon, Slow, or your own numbers).

## Viewmodel (Scene tab)

- **Custom viewmodel for this take** gives the clip its own field of view, position, bob and sway, whatever your game settings are.
- **Skins** needs weapon finishes, which the set-up does not make. Without them the weapons keep their stock look.

## Select, copy and undo

| Key | Action |
| --- | --- |
| Ctrl+Z | Undo |
| Ctrl+Shift+Z or Ctrl+Y | Redo |
| \ | History: click any step to go back to it |
| Ctrl+A | Select all keyframes |
| Ctrl+C / Ctrl+V | Copy keyframes, paste them at the playhead |
| Ctrl+D | Duplicate keyframes at the playhead |
| Alt+Left / Alt+Right | Move the selected keyframes one tick |
| Delete | Delete the selected keyframes |
| Esc | Cancel a drag |

## Graph Editor

**Shift+F3** shows the settings with keyframes as curves. Drag a keyframe to change its time and value, and drag its handles to change how it moves. Hold **Alt** to move one handle on its own. Double-click a curve to add a keyframe. The wheel zooms the value axis.

Its **Camera** tab shows where the camera is, how it turns, its lens and how fast it flies. Drag a keyframe up and down for its value, or sideways for its time. Click a name to see only that line.

| Key, in the graph | Action |
| --- | --- |
| F9 | Easy Ease |
| Shift+F9 | Easy Ease In |
| Ctrl+Shift+F9 | Easy Ease Out |
| Delete or Backspace | Delete the selected keyframes |

## Export

| Key | Action |
| --- | --- |
| P | Preview the final frame |
| Shift+G | Save a frame without the HUD |

**Export** at the top right (**Ctrl+E**) opens the page in place of the tabs; the arrow beside its title goes back.

1. **Range**: In to out, Full video, Camera path, or Loop, each with its length. The timeline shows the choice as a coloured band and darkens the rest. **Camera path** is rendered through its camera, also while you fly yourself. Moving in or out makes them the range again.
2. **Preset** sets everything at once: YouTube 1080p60, Shorts / TikTok, Frag movie, Cinematic 24 fps, Discord (10 MB), 4K60 max, or one of three bhop and movement presets. **Resolution** goes from 720p to 4K and **Frame rate** from 24 to 480; **Custom…** takes a typed one. **Aspect ratio** is 16:9, 21:9, 4:3, 1:1, 4:5 or 9:16. When the video is narrower than the picture, a frame in the picture shows what stays in. **Quality** can aim for a file under 10 or 50 MB.
3. **Format** is above it:

   | Format | Use it for |
   | --- | --- |
   | MP4 video | Sharing. At most 15 minutes |
   | PNG frames | Editing elsewhere: a folder of numbered pictures, the sound, and `timing.json` with the time and camera of every frame |
   | ProRes 422 HQ, DNxHR HQ, H.265 10-bit | Editing programs. Made with your own ffmpeg, or else with the one set-up downloaded; **Find ffmpeg…** picks another |

4. **Playback speed** plays the whole video slower or faster, from 0.1x to 2x. Slow motion for one part is in the Time tab. **Supersampling** draws larger and scales down for cleaner edges, and takes longer. **Game sound** puts the sound in.
5. **HUD** says which parts of the HUD are in the video. **Edit** opens the HUD tab.
6. Press **Render video**. The line above it says what comes out, or why it cannot. When memory is low it offers one lower setting. The taskbar shows how far it is, and a silent notification says when it is done if another window is in front.

The sections under it fold open and closed.

**Motion blur and fades**

- **Samples**, under Motion blur, averages 4 to 32 moments into each frame for smooth motion blur. It replaces the **Motion blur** of the Look tab in that video, and more moments take longer to render. **Shutter** sets how much of the frame it covers: 360° is the smoothest, 180° is crisper. A blended frame never reaches over a cut.
- **Fade in** and **Fade out** fade picture and sound from and to black.

**Render layers** save a clean map without players, a player matte, depth or normals beside the video. Each one renders the clip once more.

**Screenshot.** **Save frame** saves the picture at the playhead, up to four times as large. **Copy frame** puts it on the clipboard. **Thumbnail layers** saves the frame, the players cut out, the map without them, the matte and the depth.

**Render queue.** **Add this video** puts the video in the queue as it is now, with its settings. Add videos from other takes and maps too. **Render all** makes a file for each; **Render as one video** joins them, with a cut, a dip to black or a white flash. The queue is still there the next time you start, and **Open** loads a video from it again.

**Where files go.** `Videos\cs-sim`, unless you choose another folder under **File name and folder**. **Skip save dialog**, there too, saves without asking. **File name** sets the name; left empty, it says the map, the kills or the movement, and the day. A number is added when the name is taken. **New folder for each video**, there too, puts every video in a new folder with its name, together with its look file and layers. After a render, the buttons beside **Save frame** play the video or open its folder. Before a render the page checks that there is room on the disk.

## Settings

**Settings > General** has the editor size, accent colour, camera label and animations. **Settings > Keyboard** searches every action, changes its key, says which action lost that key, and resets one or all of them. Side mouse buttons can be bound too.

These keys are fixed: Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, Ctrl+S, Ctrl+K, Ctrl+Space, F1, Alt+[ and Alt+].

## When something is not as expected

- **The camera does not move in playback.** You are looking through your own camera. Press **5** for the camera path.
- **A keyframe vanished from the end.** Pasting leaves out keyframes past the end of the video.
- **The video is shorter than the take.** Something was trimmed. **Time > Restore full take** brings it back.
- **The depth of field is gone while motion blur is on.** The simple blur gives way to motion blur. Focus on a person or set an f-stop, and both work together.
- **The render button is grey.** The page says why just above it: no range, no disk space, or a format that needs ffmpeg.
