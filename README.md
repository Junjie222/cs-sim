# cs-sim

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) ![Platform: Windows x64](https://img.shields.io/badge/platform-Windows_x64-blue.svg)

Play Counter-Strike movement offline, record it, and turn the recording into a video with a free camera and camera paths.

It is a Windows app of its own. It does not connect to a running CS2 or change anything in it, and you can play offline. The Windows portable app checks GitHub for updates at startup. Downloads only start when you ask for them.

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
- MP4 up to 4K, PNG frames, ProRes, DNxHR and 10-bit H.265

![Nuke replay in Director with the Camera tab open and Highlights collapsed](assets/readme/director-nuke-camera.png)

## Edgebug, jumpbug and pixel surf

The movement indicator turns yellow when you land a move. You can change the default bindings in Settings.

| Edgebug | Jumpbug | Pixel surf |
| --- | --- | --- |
| Mouse 5 | Middle mouse | Mouse 4 |

<details>
<summary>Watch the three moves on Mirage</summary>

| Edgebug | Jumpbug | Pixel surf |
| --- | --- | --- |
| ![Landing on a wall edge](assets/readme/edgebug.webp) | ![Three jumpbugs across A site](assets/readme/jumpbugs.webp) | ![Sliding along the wall above Palace Alley](assets/readme/pixel-surf.webp) |

</details>

## Start it

You need 64-bit Windows 10 or 11 and about 5 GB of free disk space for the first map. Nothing else has to be installed.

1. Get `cs-sim-<version>-Windows-x64.exe` from the [releases page](https://github.com/Junjie222/cs-sim/releases/latest) and put it in any folder. It is one file and needs no installation.
2. Double-click it. The first start can take a moment, because it unpacks itself.
3. Windows may say it protected your PC, because the file is not signed. Choose "More info", then "Run anyway". Smart App Control has no such button and blocks every unsigned program.

When **New update** appears in the lobby, click it to download the latest stable version and restart. You can also check in **Settings**. The file keeps its name so shortcuts still work.

**Coming from 0.31.1 or earlier?** Close cs-sim and download the new file once. Opening it leaves the old copy in place. Point any shortcuts at the new file, or replace the old file using the same folder and filename. Your maps, recordings and settings stay.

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

The maps are Valve's, so they are not included. cs-sim makes them on your own computer. You don't need CS2 or a Steam account for that.

1. Open cs-sim and press **Set up maps**. It starts with Mirage.
2. Press **Download from Steam**. If you have CS2, the button says **Set up Mirage** and nothing of the game is downloaded.
3. Wait until Mirage is ready, then press **Play Mirage**.
4. Press **Add maps** and select a map. Use **More maps** to see the full list and pick several at once.

![Setting up Mirage from Steam until Play Mirage is available (sped up)](assets/readme/setup-mirage.gif)

Mirage is a download of 1.5 GB, needs 5 GB of free space and takes about 10 minutes to make. The others take 5 to 20 minutes each.

<details>
<summary>Size and time of each map</summary>

| | Download without CS2 | Free space needed | Kept afterwards | Time to make it |
|---|---|---|---|---|
| Mirage, with the weapons, players and sounds for all maps | 1.5 GB | 4.9 GB | 1.5 GB | 10 minutes |
| Dust II | 825 MB | 3.8 GB | 450 MB | 9 minutes |
| Inferno | 1.7 GB | 6.5 GB | 480 MB | 15 minutes |
| Nuke | 688 MB | 3.9 GB | 370 MB | 7 minutes |
| Ancient | 1.2 GB | 5.3 GB | 405 MB | 12 minutes |
| Anubis | 705 MB | 3.8 GB | 430 MB | 7 minutes |
| Overpass | 1.8 GB | 6.7 GB | 500 MB | 16 minutes |
| Train | 2.2 GB | 7.8 GB | 450 MB | 18 minutes |
| Vertigo | 504 MB | 3.5 GB | 245 MB | 6 minutes |
| Cache | 2.4 GB | 8.6 GB | 435 MB | 20 minutes |
| Cobblestone | 2.1 GB | 7.5 GB | 300 MB | 16 minutes |
| Office | 427 MB | 3.1 GB | 170 MB | 5 minutes |
| Italy | 1.5 GB | 5.9 GB | 475 MB | 14 minutes |
| Ancient Night | 1.1 GB | 5.3 GB | 405 MB | 12 minutes |
| Shoots | 997 MB | 4.8 GB | 400 MB | 11 minutes |
| Shoots Night | 1.0 GB | 4.8 GB | 400 MB | 11 minutes |
| Baggage | 1.1 GB | 5.1 GB | 415 MB | 11 minutes |
| Pool Day | 652 MB | 4.0 GB | 375 MB | 7 minutes |

With CS2 installed, only 184 MB of free tools are downloaded, once, and a map needs less free space. cs-sim finds the game by itself, or you choose its folder. It only reads that folder and changes nothing in it.

The tools make the maps, for example Python, FFmpeg and Source 2 Viewer. They go into cs-sim's own folder, and nothing is installed in Windows. The files from Steam come from Valve's servers and are deleted when the map is made. A slower computer takes longer.

If you pick several maps, they are made one after the other. You can play a map as soon as it is ready. If you close cs-sim before that, the work stops and you can go on later.

</details>

CS:GO maps are not in there yet and are only for people who want to convert them themselves, see [tools/README.md](tools/README.md#csgo-maps).

**More weapons** in the buy menu (`B`) adds 20 more knives and the decoy grenade, one by one if you like. It shows the size of each.

## Record and edit

1. Pick a map, a mode and a movement type, and press **Play**.
2. Press `F9` to start recording and again to save the take without leaving the game. `F10` saves the last 15 seconds instead.
3. To edit the recording, press `Tab` while the prompt is visible or choose **Esc ? Open take**.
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
