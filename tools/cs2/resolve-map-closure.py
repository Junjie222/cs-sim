"""Lists the pak01 (and engine) archives a set of CS2 maps needs, by following the compiled resources' own references.

usage: python resolve-map-closure.py <game dir> <out list> <map name or vpk path> [...]

<game dir> is the game/ folder of the installed Counter-Strike 2, with csgo/ and core/. Prints how many archives are missing
and writes their names to <out list>; it is empty when the installation is whole. Map files name materials and models,
materials name textures, and those references live inside the archives: once Steam has restored the missing ones ("Verify
integrity of game files"), run it again.
"""
import json
import sys
from pathlib import Path

from source2 import EMBEDDED, MISSING, Vpk, external_references

game, out, maps = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
csgo, core = Vpk(game / 'csgo/pak01_dir.vpk'), Vpk(game / 'core/pak01_dir.vpk')
ROOTS = ('.vwnod_c', '.vwrld_c', '.vmdl_c', '.vmesh_c', '.vmat_c', '.vpost_c', '.vents_c')
FOLLOW = ('.vmat_c', '.vmdl_c', '.vmesh_c', '.vwnod_c', '.vwrld_c', '.vpost_c')
# A world export never opens these.
SKIP = ('.vsnd_c', '.vsndevts_c', '.vpcf_c', '.vanim_c', '.vagrp_c', '.vseq_c', '.vphys_c', '.vnmclip_c', '.vnmgraph_c', '.vnmskel_c')
needed, unresolved, seen, queue = set(), set(), set(), []
for item in maps:
    world = Vpk(item if item.endswith('.vpk') else game / f'csgo/maps/{item}.vpk')
    for name in world.entries:
        if name.endswith(ROOTS):
            queue.extend((reference, world) for reference in external_references(world.read(name)))

while queue:
    reference, world = queue.pop()
    compiled = reference if reference.endswith('_c') else f'{reference}_c'
    if compiled.endswith(SKIP) or (compiled, world.path) in seen:
        continue
    seen.add((compiled, world.path))
    source = next((vpk for vpk in (world, csgo, core) if compiled in vpk), None)
    if source is None:
        unresolved.add(compiled)
        continue
    archive = source.archive_of(compiled)
    if source is not world and archive not in (EMBEDDED, MISSING):
        needed.add(('csgo' if source is csgo else 'core', archive))
        if not source.available(compiled):
            continue
    if compiled.endswith(FOLLOW):
        queue.extend((name, world) for name in external_references(source.read(compiled)))

missing = [f'game/{folder}/pak01_{archive:03d}.vpk' for folder, archive in sorted(needed)
           if not (game / folder / f'pak01_{archive:03d}.vpk').is_file()]
out.write_text(''.join(f'{name}\n' for name in missing), encoding='utf-8', newline='\n')
print(json.dumps({'maps': len(maps), 'resources': len(seen), 'archives': len(needed), 'missing': len(missing), 'unresolved': len(unresolved)}))
