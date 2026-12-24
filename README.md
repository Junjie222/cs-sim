# cs-sim

Play Counter-Strike movement offline, record it, and turn the recording into a video. It is a Windows app with a practice mode, bots, and a built-in editor with a free camera and camera paths.

This is a fan project. It is not affiliated with Valve, and no game files are included.

## Features

- Practice on CS2 and CS:GO maps, or play 1v5 against bots
- KZTimer, competitive, bhop and surf movement, with checkpoints and jump stats
- CS2's weapons, finishes, gloves and grenades
- Free camera, camera paths, cuts and split screen
- Slow motion, freezes and rewinds
- Move the people in a recording, or add new ones
- Weather, sun, fog, colour and focus
- MP4 up to 4K and PNG frames, or ProRes and DNxHR if ffmpeg is installed

## Start it

There is no download yet, so it has to be run from source. You need Windows 10 or 11, Git and Node.js 24.

```powershell
git clone https://github.com/Junjie222/cs-sim
cd cs-sim
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
```

After that, `launch.bat` starts it with a double click.

## Maps

A fresh copy starts with an empty map list, because the maps are Valve's. They have to be made on your own computer from your own copy of the game. [tools/README.md](tools/README.md) says how.

Finished maps go into `Documents\cs-sim\maps`. A map without its weapons or players still opens: missing guns and players are not drawn, and a line on the screen says so.

## Record and edit

1. Pick a map, a mode and a movement type, and press **Play**.
2. `F9` starts a recording. `F10` saves the last 15 seconds instead.
3. **End game** in the pause menu opens the recording in the editor.
4. Fly with `WASD` and the right mouse button, and press `K` to set a camera key. Move along the timeline, fly on and press `K` again: two keys make a path.
5. **Export** at the top right makes the video.

[PLAYING.md](PLAYING.md) has the controls, weapons, movement and settings. [GUIDE.md](GUIDE.md) goes through the editor.

<details>
<summary>Main keys</summary>

| Key | Does |
|---|---|
| `Space` or mouse wheel | Jump, hold for auto bhop |
| `Ctrl`, `Shift` | Crouch, walk |
| `Mouse 4`, `Mouse 5` | Pixel surf, edgebug (hold to slide) |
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
| Maps and game files | `Documents\cs-sim` |
| Recordings you save (`Ctrl+S`) | `Documents\cs-sim\Takes` |
| The last 12 recordings, saved or not | `%APPDATA%\cs-sim\Recent takes` |
| Videos | `Videos\cs-sim` |
| Settings | `%APPDATA%\cs-sim` |

## Build and test

`npm test` runs the tests. Those that need game files are skipped when there are none. `npm run package:win` makes a portable exe in `release`. It is not signed, so Windows will warn about it. [DEVELOPING.md](DEVELOPING.md) lists the longer checks.

## Credits

Ground acceleration, recoil and grenade flight are adapted from [cs2.c](https://github.com/Infatoshi/cs2.c). Materials and lighting build on [ValveResourceFormat](https://github.com/ValveResourceFormat/ValveResourceFormat). The full list is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT licence, see [LICENSE](LICENSE). Counter-Strike and Steam are trademarks of Valve Corporation.
