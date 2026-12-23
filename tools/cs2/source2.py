"""Readers for the Source 2 containers the map tools use: VPK archives, compiled resources and compiled textures.

- Vpk opens a *_dir.vpk (or a single-file map .vpk) and reads files out of it and its numbered archives.
- resource_blocks / external_references read a compiled resource's block table and its RERL block (what it refers to).
- Texture parses a .vtex_c and returns its GPU-compressed mip levels as the game stores them, largest first.
Layouts follow ValveResourceFormat (MIT, https://github.com/ValveResourceFormat/ValveResourceFormat).
"""
import struct
from pathlib import Path

EMBEDDED = 0x7FFF
MISSING = 999


class Vpk:
    def __init__(self, path):
        self.path = Path(path)
        with self.path.open('rb') as file:
            signature, version, tree_size = struct.unpack('<III', file.read(12))
            if signature != 0x55AA1234:
                raise ValueError(f'{self.path} is not a VPK')
            header = 28 if version == 2 else 12
            file.seek(header)
            tree = file.read(tree_size)
        self.data_start = header + tree_size
        self.entries = {}
        offset = 0

        def name():
            nonlocal offset
            end = tree.index(0, offset)
            value = tree[offset:end].decode('utf-8', 'replace')
            offset = end + 1
            return value

        while extension := name():
            while directory := name():
                while stem := name():
                    _, preload, archive, start, length, _ = struct.unpack_from('<IHHIIH', tree, offset)
                    offset += 18
                    head = tree[offset:offset + preload]
                    offset += preload
                    full = f'{stem}.{extension}' if directory == ' ' else f'{directory}/{stem}.{extension}'
                    self.entries[full.lower()] = (archive, start, length, head)
        self._files = {}

    def __contains__(self, name):
        return name.lower() in self.entries

    def archive_path(self, archive):
        return self.path if archive == EMBEDDED else self.path.with_name(self.path.name.replace('_dir.vpk', f'_{archive:03d}.vpk'))

    def archive_of(self, name):
        entry = self.entries.get(name.lower())
        return None if entry is None else entry[0]

    def available(self, name):
        entry = self.entries.get(name.lower())
        return entry is not None and (entry[2] == 0 or self.archive_path(entry[0]).is_file())

    def read(self, name):
        archive, start, length, head = self.entries[name.lower()]
        if not length:
            return head
        file = self._files.get(archive)
        if file is None:
            file = self._files[archive] = self.archive_path(archive).open('rb')
        file.seek(start + (self.data_start if archive == EMBEDDED else 0))
        data = file.read(length)
        if len(data) != length:
            raise EOFError(f'{name}: archive {archive} is truncated')
        return head + data

    def close(self):
        for file in self._files.values():
            file.close()
        self._files.clear()


def resource_blocks(data):
    """{ four-character type: (offset, size) } of a compiled resource (the last block of a type wins)."""
    _, _, _, block_offset, block_count = struct.unpack_from('<IHHII', data, 0)
    base = 8 + block_offset
    blocks = {}
    for index in range(block_count):
        row = base + index * 12
        kind = data[row:row + 4].decode('latin1')
        offset, size = struct.unpack_from('<II', data, row + 4)
        blocks[kind] = (row + 4 + offset, size)
    return blocks


def external_references(data):
    """Names of the resources a compiled resource refers to."""
    try:
        block = resource_blocks(data).get('RERL')
    except struct.error:
        return []
    if not block or not block[1]:
        return []
    start = block[0]
    offset, count = struct.unpack_from('<II', data, start)
    names = []
    for index in range(count):
        row = start + offset + index * 16
        pointer = row + 8 + struct.unpack_from('<I', data, row + 8)[0]
        end = data.index(0, pointer)
        names.append(data[pointer:end].decode('utf-8', 'replace').lower())
    return names


# VTexFormat values; compressed blocks are 4x4 texels.
FORMATS = {1: ('bc1', 8), 2: ('bc3', 16), 19: ('bc6h', 16), 20: ('bc7', 16), 21: ('bc5', 16), 27: ('bc4', 8)}
RAW_FORMATS = {3: ('r8', 1), 4: ('rgba8', 4), 28: ('bgra8', 4), 10: ('rgba16f', 8)}


class Texture:
    """A compiled texture. levels() returns (width, height, bytes) from the largest mip down."""

    def __init__(self, data):
        self.data = data
        start = resource_blocks(data)['DATA'][0]
        self.version, self.flags = struct.unpack_from('<HH', data, start)
        self.reflectivity = struct.unpack_from('<4f', data, start + 4)
        self.width, self.height, self.depth, self.format, self.mips = struct.unpack_from('<HHHBB', data, start + 20)
        _, extra_offset, extra_count = struct.unpack_from('<III', data, start + 28)
        self.compressed_sizes = None
        self.actual_width, self.actual_height = self.width, self.height
        table = start + 32 + extra_offset
        for index in range(extra_count):
            row = table + index * 12
            kind, offset, size = struct.unpack_from('<III', data, row)
            body = row + 4 + offset
            if kind == 3 and size >= 6:  # FILL_TO_POWER_OF_TWO: the used part of the padded image
                _, width, height = struct.unpack_from('<HHH', data, body)
                if 0 < width <= self.width and 0 < height <= self.height:
                    self.actual_width, self.actual_height = width, height
            elif kind == 4:  # COMPRESSED_MIP_SIZE
                compressed, sizes_offset, count = struct.unpack_from('<III', data, body)
                if compressed:
                    self.compressed_sizes = struct.unpack_from(f'<{count}I', data, body + 4 + sizes_offset)
        # The mips follow the resource itself, smallest first.
        self.payload = struct.unpack_from('<I', data, 0)[0]
        self.encoding, self.unit = FORMATS.get(self.format) or RAW_FORMATS.get(self.format) or (f'format{self.format}', 0)

    @property
    def block_compressed(self):
        return self.format in FORMATS

    def level_bytes(self, width, height):
        layers = max(1, self.depth) * (6 if self.flags & 0x10 else 1)
        if self.block_compressed:
            return max(1, (width + 3) // 4) * max(1, (height + 3) // 4) * self.unit * layers
        return width * height * self.unit * layers

    def levels(self, max_size=None):
        import lz4.block
        offset = self.payload
        found = []
        for level in range(self.mips - 1, -1, -1):
            width, height = max(1, self.width >> level), max(1, self.height >> level)
            full = self.level_bytes(width, height)
            stored = self.compressed_sizes[level] if self.compressed_sizes else full
            if not max_size or max(width, height) <= max_size:
                raw = self.data[offset:offset + stored]
                if stored < full:
                    raw = lz4.block.decompress(raw, uncompressed_size=full)
                if len(raw) != full:
                    raise ValueError(f'mip {level}: {len(raw)} bytes, expected {full}')
                found.append((width, height, raw))
            offset += stored
        return found[::-1]
