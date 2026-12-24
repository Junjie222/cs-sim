# Base weapons and players

These scripts build the first weapons of the Counter-Strike maps from an installed Counter-Strike 2: slots 0, 1, 12 and 32-45 (listed in `slots.json`), with their first-person models and sounds, and the CT and T player models. The weapons after them (46-90) come from `tools/cs2/prepare-weapon-armory.py` and `tools/cs2/prepare-knife-armory.py`.

There is no game data in this folder, and the game is only read.

## What you need

- Counter-Strike 2, installed and updated in Steam. If a script says an archive is missing, verify the game files in Steam.
- [Source 2 Viewer](https://s2v.app) (`Source2Viewer-CLI.exe`, tried with 21.2), passed with `--s2v`
- the [SourceIO](https://github.com/REDxEYE/SourceIO) addon for Blender, unpacked: `--addon` is the folder that holds `SourceIO/`. Blender itself is not needed.
- `ffmpeg`, Node.js 20 or newer, and Python 3.11 or newer with `numpy` and `Pillow`

## Order

Run from the repository. `<CS2>` is the folder that holds `game/csgo`, `<addon>` the one that holds `SourceIO/`.

```sh
B=tools/cs2/base  E=build/cs2-base/export  S=build/cs2-base/stage  P=build/cs2-base/players

# 1. Export the models and clips
python $B/export-base.py --cs2 "<CS2>" --out $E --s2v "<Source2Viewer-CLI.exe>"

# 2. The weapons in the hands of other players
node $B/pack-held-models.mjs --models $E/weapons --out $S
python $B/add-held-motion.py --stage $S --clips $E/viewmodel --addon "<addon>"

# 3. The first-person models
python $B/assemble-povs.py --stage $S --arms $E/players/weapons/models/shared/arms/weapon_arms.glb --clips $E/viewmodel --addon "<addon>"

# 4. The players, then all their clips
python $B/export-team-clips.py --cs2 "<CS2>" --out $E --s2v "<Source2Viewer-CLI.exe>"
python $B/assemble-players.py --stage $S --models $E/players --clips $E/world --addon "<addon>"
python -I tools/cs2/build-team-animations.py --source-dir $S/source-teams --out-dir $P --addon "<addon>" \
  --dmx-root $E/world --idle-root $E/world --knife-root $E/knife --pistol-root $E/pistol --hold-root $E/hold --draw-root $E/draw

# 5. The sounds
python $B/build-sounds.py --cs2 "<CS2>" --out build/cs2-base/sounds --s2v "<Source2Viewer-CLI.exe>"

# 6. Look at what would be installed, then add --apply
python $B/install-base.py --stage $S --sounds build/cs2-base/sounds --players $P
```

The app's own set-up runs these scripts too, see "The maps of the game in one go" in [tools/README.md](../../README.md). It adds the M4A4 and M4A1-S (`tools/setup/build-m4.py`) and writes everything into the library's `shared` folder with `install-base.py --shared`; `install-cs-map.py` gives it from there to each map.

## One more weapon

For a library the set-up made, any of the other weapons (12, 33, 36, 42 and 46-90) can be added alone. `<library>` is the cs-sim folder, and the hands come from the weapons in its `shared` folder.

```sh
python tools/setup/build-weapon.py --slots 53,80 --cs2 "<CS2>" --s2v "<Source2Viewer-CLI.exe>" --addon "<addon>" --hands "<library>/shared" --stage build/more/stage --work build/more/work
python $B/build-sounds.py --slots 53,80 --cs2 "<CS2>" --s2v "<Source2Viewer-CLI.exe>" --out build/more/sounds
python tools/setup/add-weapon.py --library "<library>" --slots 53,80 --stage build/more/stage --sounds build/more/sounds
node tools/cs2/render-weapon-icons.mjs --maps-dir "<library>" --map shared --out "<library>/game-files/assets/weapon-icons" --slots 53,80
```

The files are the same as those of the tools that make all weapons. `add-weapon.py` writes into `shared` and into the maps the set-up made, and no others; a map made later takes the weapon from `shared`. It can be run again at any time, and without `--slots` it gives the maps what they lack. Exit code 3 of the first and third script: some weapons were left out, and a line says why.

## Without the set-up

`install-base.py` puts the files into every installed Counter-Strike map. Without any map it starts `de_mirage` with the weapons alone; build Mirage next with `tools/cs2/build-cs-maps.sh`, then the other maps, which take weapons and players from it.

After Mirage is installed, `python $B/mirage-vents.py` makes its two vent covers breakable. Run it again whenever Mirage was installed again.

## Good to know

- `slots.json` holds what was set by hand: where the grip and the muzzle are, which clip plays when, and the few corrections (the Desert Eagle's hammer, the tilt of the USP-S in the hand).
- The scripts are deterministic: the same game files give the same models.
- The third-person Karambit moves with its viewmodel clips. `add-held-motion.py` does that once and refuses a second run; pack slot 12 again first.
- `rig_glb.py` is shared code and does nothing on its own.
