import pathlib
import re
import struct
import sys

with pathlib.Path(sys.argv[1]).open("rb") as source:
    signature, version, tree_size = struct.unpack("<III", source.read(12))
    assert signature == 0x55AA1234 and version == 2
    source.read(16)
    tree = source.read(tree_size)

offset = 0


def read_name():
    global offset
    end = tree.index(0, offset)
    value = tree[offset:end].decode()
    offset = end + 1
    return value


pattern = re.compile(sys.argv[2], re.I)
for extension in iter(read_name, ""):
    for directory in iter(read_name, ""):
        for stem in iter(read_name, ""):
            crc, preload, archive, start, length, terminator = struct.unpack_from("<IHHIIH", tree, offset)
            assert terminator == 0xffff
            offset += 18 + preload
            name = f"{directory}/{stem}.{extension}"
            if pattern.search(name):
                print(f"{archive:03d} {name}")
