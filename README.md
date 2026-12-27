# cs-sim

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) ![Platform: Windows x64](https://img.shields.io/badge/platform-Windows_x64-blue.svg)

Play Counter-Strike movement offline, record it, and turn the recording into a video with a free camera and camera paths.

It is a Windows app of its own. It does not connect to a running CS2 or change anything in it, and it only goes online when you press a button that downloads files for a map or a weapon.

![Up the ladder on Nuke and a shot in the air above A, with motion blur](assets/readme/nuke-ladder.webp)

This is a fan project. It is not affiliated with Valve, and no game files are included.

If something breaks, [open an issue](https://github.com/Junjie222/cs-sim/issues/new/choose). If you want to help, see [CONTRIBUTING.md](CONTRIBUTING.md).

[Download the newest version](https://github.com/Junjie222/cs-sim/releases/latest) and follow [Start it](#start-it).

## Features

- Practice on CS2 and CS:GO maps, or play 1v5 against bots
- KZTimer, competitive, bhop, CS:S and surf movement, with checkpoints and jump stats
- Edgebugs, jumpbugs, edgejumps and pixel surfs, each on its own key
- Rifles, pistols, the AWP, knives and grenades from CS2
- Free camera, camera paths, cuts, split screen and slow motion
- Move the players in a recording, or add new ones
- Motion blur, depth of field, colour, weather, sun and fog
- Your HUD, kill feed, crosshair, speed and key hints in the video, if you want them
- MP4 up to 4K and PNG frames, or ProRes and DNxHR if ffmpeg is installed

![Nuke replay in Director with the Camera tab open and Highlights collapsed](assets/readme/director-nuke-camera.png)

## Edgebug, jumpbug and pixel surf

Each has its own key, and the small `eb`, `jb` or `px` above your speed turns yellow when it works. You can change the keys in the settings.

<table>
  <tr>
    <td width="50%"><img src="assets/readme/edgebug.webp" alt="A long fall onto the edge of a low wall in Mirage's middle, keeping the speed, then sliding along the next wall"><br>Edgebug, <code>Mouse 5</code></td>
    <td width="50%"><img src="assets/readme/jumpbugs.webp" alt="A drop into Bombsite A on Mirage and three jumpbugs in a row across it, each one lighting up jb"><br>Jumpbug, middle mouse</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/pixel-surf.webp" alt="Sliding along a wall high above Palace Alley on Mirage without falling"><br>Pixel surf, <code>Mouse 4</code></td>
    <td width="50%"><img src="assets/readme/in-a-row.webp" alt="A pixel surf, an edgebug, two jumpbugs and another edgebug in four seconds"><br>All of them in a row</td>
  </tr>
</table>

## Clips

All clips here were played, recorded and exported in cs-sim.

<table>
  <tr>
    <td width="50%"><img src="assets/readme/shot-nuke.webp" alt="A jump shot from the silo on Nuke, seen from the ground"><br>Free camera, Nuke</td>
    <td width="50%"><img src="assets/readme/shot-lake.webp" alt="Low, tilted camera behind a player on Lake"><br>Free camera, Lake</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/mirage-boxes.webp" alt="From box to box over the A site of Mirage, with the AWP out on landing"><br>First person, Mirage</td>
    <td width="50%"><img src="assets/readme/train.webp" alt="Turning in the air between the trains on Train"><br>First person, Train</td>
  </tr>
</table>

## Start it

You need 64-bit Windows 10 or 11 and about 5 GB of free disk space for the first map. Nothing else has to be installed.

1. Get `cs-sim-<version>-Windows-x64.exe` from the [releases page](https://github.com/Junjie222/cs-sim/releases/latest) and put it in any folder. It is one file and needs no installation.
2. Double-click it. The first start can take a moment, because it unpacks itself.
3. Windows may say it protected your PC, because the file is not signed. Choose "More info", then "Run anyway". Smart App Control has no such button and blocks every unsigned program.

For a newer version, download it and delete the old file. Your maps, recordings and settings stay.

<details>
<summary>Run it from source</summary>

You need [Git](https://git-scm.com/downloads/win) and [Node.js 24](https://nodejs.org). Open a Command Prompt in the folder where you want to keep it:

```bat
git clone https://github.com/Junjie222/cs-sim
cd cs-sim
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
```

After that, `launch.bat` starts it with a double click. To update, run `git pull` and then the last three commands again.

</details>

## Set up maps

The maps, weapons and sounds are Valve's, so they are not included. cs-sim makes them on your own computer. The first time, the lobby says "No maps yet". Press **Set up maps**. It starts with Mirage:

- If CS2 is installed, cs-sim finds it, or you choose its folder. It only reads that folder and changes nothing in it.
- If not, it offers to download the files it needs from Steam. They come from Valve's servers, and you don't need a Steam account.

Before anything starts, it shows what it downloads, how much space it needs and about how long it takes:

| | Download | Free space needed | Kept afterwards | Time |
|---|---|---|---|---|
| Mirage, with CS2 installed | 184 MB | 3.4 GB | 1.5 GB | about 10 minutes |
| Mirage, from Steam | 1.5 GB | 4.9 GB | 1.5 GB | about 10 minutes after the download |
| Then Dust II, with CS2 installed | nothing | 3.1 GB | 450 MB | about 9 minutes |
| Then Dust II, from Steam | 825 MB | 3.8 GB | 450 MB | about 9 minutes after the download |

It takes longer on a slower computer. 184 MB of the first download are free tools that make the maps, such as Python, FFmpeg and Source 2 Viewer. They go into cs-sim's own folder, and nothing is installed in Windows. The files from Steam are deleted when the map is made.

You can play a map as soon as it is ready. If you close cs-sim before that, the work stops and you can go on later.

**Add maps** in the lobby adds Dust II. **More weapons** in the buy menu (`B`) adds 20 more knives and the decoy grenade, one by one if you like. It shows the size of each.

## Record and edit

1. Pick a map, a mode and a movement type, and press **Play**.
2. `F9` starts a recording. `F10` saves the last 15 seconds instead.
3. **End game** in the pause menu (`Esc`) opens the recording in the editor.
4. Fly with `WASD` and the right mouse button, and press `K` to add a camera keyframe. Move along the timeline, fly on and press `K` again: two keyframes make a path. `F3` plays it.
5. **Export** at the top right makes the video.

[PLAYING.md](PLAYING.md) has the controls, weapons, movement and settings. [GUIDE.md](GUIDE.md) goes through the editor.

<details>
<summary>Main keys</summary>

| Key | Does |
|---|---|
| `Space` or mouse wheel | Jump, hold `Space` for auto bhop |
| `Ctrl`, `Shift` | Crouch, walk |
| `Mouse 5` | Edgebug, hold it while you fall towards an edge |
| Middle mouse | Jumpbug, hold it while you fall |
| `Mouse 4` | Pixel surf, hold it while you fall along a wall |
| `Alt` | Edgejump |
| `Z` | Noclip |
| `B` | Buy menu |
| `C`, `T`, `U` | In Practice: save a checkpoint, go back to it, undo |
| `F9`, `F10` | Record, save the last 15 seconds |
| `H` | Next HUD style |
| `Esc` | Pause and settings |

</details>

## Where it keeps things

| What | Where |
|---|---|
| Maps, weapons and the tools that make them | `Documents\cs-sim` |
| Recordings you save (`Ctrl+S`) | `Documents\cs-sim\Takes` |
| The last 12 recordings, saved or not | `%APPDATA%\cs-sim\Recent takes` |
| Videos | `Videos\cs-sim` |
| Settings | `%APPDATA%\cs-sim` |

To remove everything, delete those folders and the exe, or the folder you cloned. Move the recordings and videos you want to keep first. To get about 0.5 GB back and keep the maps, delete only `Documents\cs-sim\setup\tools`. The tools are downloaded again when they are needed.

## Known limits

- Only Mirage and Dust II can be set up inside the app. Other maps, like the ones in the clips, are made on the command line: see [tools/README.md](tools/README.md).
- It has been tested on one PC so far: Windows 11, 16 GB of memory and an RTX 5060.
- The set-up makes weapons in their stock look, without finishes or glove skins.
- It is made for mouse and keyboard. Controllers do not work.
- Making Dust II takes up to 3 GB of memory.
- A video can be up to 15 minutes long.

## Build and test

`npm test` runs the tests. Those that need game files are skipped when there are none. `npm run package:win` makes a portable exe in `release`. [DEVELOPING.md](DEVELOPING.md) lists the longer checks, and [tools/README.md](tools/README.md) says how maps and weapons are made.

## Credits

Ground acceleration, recoil and grenade flight are adapted from [cs2.c](https://github.com/Infatoshi/cs2.c). Materials and lighting build on [ValveResourceFormat](https://github.com/ValveResourceFormat/ValveResourceFormat). The full list is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT licence, see [LICENSE](LICENSE). Counter-Strike and Steam are trademarks of Valve Corporation.
