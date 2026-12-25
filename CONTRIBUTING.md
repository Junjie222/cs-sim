# Contributing

Help is welcome, and a lot of it needs no code. For anything bigger than a small fix, open an issue first so we can agree on it before you put time into it.

## What helps most

1. Trying it on another PC. Open an issue with your graphics card, memory and screen size, and what did and did not work.
2. Trying **Set up maps**, with CS2 installed and without it. Say how long it took and where it stopped, if it did.
3. Bug reports with steps that make the bug happen again.
4. Anything under [Known limits](README.md#known-limits).

## Report a bug

Use the [bug form](https://github.com/Junjie222/cs-sim/issues/new/choose). If there is a log, the end of it helps the most:

| What went wrong | Log |
|---|---|
| Setting up a map or a weapon | `Documents\cs-sim\setup\setup.log` (**Open log** in the app shows it) |
| The app crashed or loaded itself again | `%APPDATA%\cs-sim\crash.log` |

A log can have your Windows user name in it. Run this in PowerShell. It puts `log-to-share.txt` on the desktop, with the last 300 lines and the name replaced:

```powershell
$log = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "cs-sim\setup\setup.log"
$out = Join-Path ([Environment]::GetFolderPath("Desktop")) "log-to-share.txt"
(Get-Content $log -Tail 300 -Encoding UTF8) -replace [regex]::Escape((Split-Path $env:USERPROFILE -Leaf)), 'USER' | Set-Content $out -Encoding UTF8
```

For the crash log, use `$log = "$env:APPDATA\cs-sim\crash.log"` as the first line. Read the text before you post it. Please don't attach game files or anything from the `maps`, `shared` and `game-files` folders.

## Build it

You need the tools listed in the README under [Start it](README.md#start-it). You don't need CS2 or any maps to build it or to run the tests. In a Command Prompt:

```bat
git clone https://github.com/YOUR-NAME/cs-sim
cd cs-sim
npm ci --ignore-scripts
node node_modules/electron/install.js
npm test
npm start
```

Tests that need game files are skipped when there are none. One test file runs alone with `node --test tests/<name>.test.mjs`. [DEVELOPING.md](DEVELOPING.md) has the checks that open the app on real maps.

## Where code goes

| Folder | What belongs there |
|---|---|
| `src` | The app. `.mjs` files run in the page: movement, bots, grenades, recording, editor. `.cjs` files run in Electron: windows, files, the set-up |
| `tests` | Tests that run with Node alone. Put logic in a module of its own when you can, so that it can be tested here |
| `tools/setup`, `tools/cs2` | The scripts that make maps and weapons, see [tools/README.md](tools/README.md) |
| `tools/smoke` | Checks that open the app off screen |
| `src-tauri` | The Tauri version |

## Style

- Two spaces, no tabs, single quotes. There is no formatter, so please don't reformat lines you are not changing.
- Comments say why something is done, or what went wrong without it.
- Text in the app is short and plain.

## Pull requests

- Start from `master` and keep each pull request to one change.
- Run `npm test`, and say what you tried in the app. If you could not try it, say so.
- If you fix a bug that can be shown without the app, add a test that fails without your fix.
- Add a picture if the app looks different.
- Commit messages are one line that says what changes.
- Commits show the name and e-mail address your git is set to. GitHub can give you a [private address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address).

I may ask for changes, or say no if something does not fit.

## What I won't take

- Anything that reads or changes a running CS2, or is meant for online play.
- Game files, or anything copied out of them, such as models, textures, sounds or maps. This goes for test files too.
- Made-up models for guns, players or maps. The app shows the ones from CS2 or none.
- Code or data from another project without a licence that fits MIT. If the licence fits, say where it comes from and add it to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Licence

What you contribute is under the project's [MIT licence](LICENSE). You keep the copyright to it.
