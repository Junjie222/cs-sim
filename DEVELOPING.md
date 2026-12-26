# Developing

[README.md](README.md) says how to build and test. These are the longer checks, for a computer where **Set up maps** has made Mirage and Dust II. All of them run off screen.

After `npm run build`, run `node tools/smoke/benchmark.mjs Mirage practice` or `node tools/smoke/benchmark.mjs Mirage match` to test warmup cancellation, completion and return to the original mode. The hidden GPU window uses an isolated profile. It writes the summary and per-segment timings to `build/benchmark-<map>-<mode>/result.json`.

Run `node tools/smoke/dust2-bots.mjs` to check that the bots reach both sites of the installed Dust II, without a window. Run `node tools/smoke/map-smoke.mjs build/dust2-review local-dust2` for pictures of the map from a take in the editor.

More checks, all off screen. Run `npm run build` first; all but `map-bots` open the built app:

| Command | Checks |
| --- | --- |
| `node tools/smoke/map-check.mjs <out folder> <codes...>` | Loads maps and saves two pictures and a JSON per map |
| `node tools/smoke/map-speed.mjs [codes] [--try no-water,msaa=0]` | How fast maps are drawn, in one table: pictures a second, processor and graphics card time, draws, triangles, shadow maps. Its switches leave out one thing at a time; they are listed at the top of the file |
| `node tools/smoke/map-bots.mjs <code> [seeds] [seconds]` | Without a window: bots reach every objective; exit 1 below 95%. `TRACE=1` prints where late bots were, `COLLISION_CACHE=<folder>` keeps the collision grid |
| `node tools/smoke/lobby.mjs [--play <code>]` | The lobby; with `--play` also a failed map load and map change, and the way back |
| `node tools/smoke/impact-fx.mjs <out> [map code] [names]` | Marks, body hits, sprays, casings and tracers, and a short live fight |
| `node tools/smoke/utility-fx.mjs <out> [map code] [names]` | Every grenade effect, and its GPU cost |
| `node tools/smoke/director-review.mjs <take> <dir>` | Scrubbing in both directions, exported frames against stills, and Esc during drags |
| `node tools/smoke/director-layout.mjs <take> <dir> <w>x<h>` | Editor text that does not fit |

The editor's features register their commands, tracks and panels through `src/editor-registry.mjs` (`src/editor-rooms.mjs` says in which section of which tab a panel goes); the menu item, key, settings row, help line and search entry follow from that one description. `src/asset-folders.json` lists every folder of game files the page may ask for; they are served from the library and never packaged, and `tests/packaged-assets.test.mjs` fails when one is. Tests that need game files skip when there are none.

There is also a Tauri version of the app in `src-tauri`, with the same page. `npm run tauri:dev` starts it and `npm run package:tauri` builds it into `release/tauri`; both need Rust. It has no **Set up maps**, so it plays the maps the Electron version has made.
