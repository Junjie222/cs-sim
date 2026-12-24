"""Reads Valve VPK archives (versions 1 and 2): the directory of pak01_dir.vpk and its files in pak01_NNN.vpk.

The game may lie on a slow USB disk, so whole reads are cached: `Vpk(dir, cache=...)` keeps every file it reads under the cache folder,
and `prefetch(names)` reads a map's files in archive and offset order, which is one sweep over the disk.
"""
import hashlib
import os
import struct
import zlib
from pathlib import Path


def parse_directory(data):
    """{path: (archive, offset, length, preload bytes, crc)} of a VPK directory file; archive 0x7fff is the file itself."""
    signature, version, tree = struct.unpack_from('<III', data, 0)
    if signature != 0x55aa1234 or version not in (1, 2):
        raise ValueError('not a VPK directory')
    at = 12 if version == 1 else 28
    embedded = at + tree
    entries = {}

    def text():
        nonlocal at
        end = data.index(b'\0', at)
        value = data[at:end].decode('utf-8', 'replace')
        at = end + 1
        return value

    while True:
        extension = text()
        if not extension:
            break
        while True:
            folder = text()
            if not folder:
                break
            while True:
                name = text()
                if not name:
                    break
                crc, preload, archive, offset, length, _ = struct.unpack_from('<IHHIIH', data, at)
                at += 18
                head = data[at:at + preload]
                at += preload
                path = ('' if folder == ' ' else folder + '/') + name + ('' if extension == ' ' else '.' + extension)
                entries[path.lower()] = (archive, offset + (embedded if archive == 0x7fff else 0), length, head, crc)
    return entries


class Vpk:
    def __init__(self, directory, cache=None):
        self.directory = Path(directory)
        self.entries = parse_directory(self.directory.read_bytes())
        self.cache = Path(cache) if cache else None
        self.handles = {}

    def __contains__(self, name):
        return name.lower() in self.entries

    def archive_path(self, archive):
        name = self.directory.name
        return self.directory if archive == 0x7fff else self.directory.with_name(name.replace('_dir.vpk', f'_{archive:03d}.vpk'))

    def available(self, name):
        entry = self.entries.get(name.lower())
        return entry is not None and (entry[2] == 0 or self.archive_path(entry[0]).exists())

    def cached(self, name):
        if not self.cache:
            return None
        digest = hashlib.sha1(name.lower().encode()).hexdigest()
        return self.cache / digest[:2] / f'{digest[2:]}.bin'

    def read(self, name):
        entry = self.entries.get(name.lower())
        if entry is None:
            return None
        archive, offset, length, head, crc = entry
        if not length:
            return head
        cached = self.cached(name)
        if cached is not None and cached.exists() and cached.stat().st_size == len(head) + length:
            return cached.read_bytes()
        if archive not in self.handles:
            # One archive open at a time is enough: files are read in archive order.
            for handle in self.handles.values():
                handle.close()
            self.handles = {}
            path = self.archive_path(archive)
            if not path.exists():
                raise FileNotFoundError(f'{path.name} (for {name})')
            self.handles[archive] = path.open('rb')
        handle = self.handles[archive]
        handle.seek(offset)
        data = head + handle.read(length)
        if len(data) != len(head) + length:
            raise EOFError(f'{self.archive_path(archive).name} ends inside {name}')
        if zlib.crc32(data) != crc:
            # An archive Steam is still updating has its full size already, with zeros where data is to come.
            raise EOFError(f'{self.archive_path(archive).name} has no valid data for {name}')
        if cached is not None:
            cached.parent.mkdir(parents=True, exist_ok=True)
            staging = cached.with_suffix(f'.{os.getpid()}')
            staging.write_bytes(data)
            os.replace(staging, cached)
        return data

    def prefetch(self, names):
        """Caches the named files in disk order; returns how many are missing from the archives."""
        wanted = sorted({name.lower() for name in names if name.lower() in self.entries},
                        key=lambda name: self.entries[name][:2])
        missing = 0
        for name in wanted:
            cached = self.cached(name)
            if cached is not None and cached.exists():
                continue
            try:
                self.read(name)
            except (FileNotFoundError, EOFError):
                missing += 1
        return missing


class GameFiles:
    """A map's search path: its pakfile first, then the game's VPKs."""

    def __init__(self, pak, *vpks):
        self.pak, self.vpks = pak, [vpk for vpk in vpks if vpk]
        self.unavailable = set()

    def __contains__(self, name):
        return name in self.pak or any(name in vpk for vpk in self.vpks)

    def read(self, name):
        name = name.replace('\\', '/').lower()
        data = self.pak.read(name)
        if data is not None:
            return data
        for vpk in self.vpks:
            try:
                data = vpk.read(name)
            except (FileNotFoundError, EOFError) as error:
                self.unavailable.add(str(error))
                continue
            if data is not None:
                return data
        return None
