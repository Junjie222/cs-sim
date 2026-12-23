"""Tests of the native light packer: python tools/cs2/test_source_light.py (no game files needed)."""
import importlib.util
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
spec = importlib.util.spec_from_file_location('pack_source_light', HERE / 'pack-source-light.py')
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)

ATLAS = (64, 64, 32)


def volume(**changes):
    return {'classname': 'env_combined_light_probe_volume', 'origin': [100.0, 0.0, 0.0], 'angles': [0.0, 0.0, 0.0], 'box_mins': [-10.0, -20.0, -30.0], 'box_maxs': [10.0, 20.0, 30.0],
            'edge_fade_dists': [8.0, 8.0, 8.0], 'light_probe_size_x': 4, 'light_probe_size_y': 5, 'light_probe_size_z': 6, 'light_probe_atlas_x': 1, 'light_probe_atlas_Y': 2,
            'light_probe_atlas_Z': 3, 'array_index': 0, 'cubemaptexture': 'x.vtex', 'indoor_outdoor_level': 0, **changes}


def local(row, point):
    m = row['worldToLocal']
    return [sum(m[axis * 4 + i] * point[i] for i in range(3)) + m[axis * 4 + 3] for axis in range(3)]


class Volumes(unittest.TestCase):
    def test_a_volume_maps_the_world_into_its_box(self):
        turned = tool.light_volumes([volume(angles=[0.0, 90.0, 0.0])], (), 1, ATLAS)[0]
        for value, expected in zip(local(turned, [100, 5, 3]), [5, 0, 3]):
            self.assertAlmostEqual(value, expected, places=4)
        self.assertEqual((turned['atlasOffset'], turned['probeSize'], turned['cube']), ([1, 2, 3], [4, 5, 6], 0))

    def test_indoor_volumes_come_first_and_then_smaller_ones(self):
        rows = tool.light_volumes([volume(), volume(box_maxs=[5.0, 5.0, 5.0], array_index=1), volume(indoor_outdoor_level=2, box_maxs=[500.0, 500.0, 500.0], array_index=2)], (), 3, ATLAS)
        self.assertEqual([row['cube'] for row in rows], [2, 1, 0])

    def test_what_a_volume_cannot_light_with_is_left_out(self):
        rows = tool.light_volumes([volume(StartDisabled=True), volume(box_maxs=[-10.0, 0.0, 0.0]), {'classname': 'light_omni2'},
                                   volume(classname='env_cubemap_box'), volume(classname='env_light_probe_volume'), volume(light_probe_atlas_x=63, array_index=9)], (), 1, ATLAS)
        self.assertEqual(len(rows), 2)
        cube, probes = sorted(rows, key=lambda row: 'probeSize' in row)
        self.assertTrue('probeSize' not in cube and cube['cube'] == 0)
        self.assertEqual((probes['cube'], probes['edgeFade']), (-1, [0, 0, 0]))

    def test_the_brightness_of_a_cubemap(self):
        flat = [0.0] * 27
        flat[0] = flat[9] = flat[18] = 2.0
        identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
        self.assertAlmostEqual(tool.normalization(flat, 0, identity)[3], 2 * 0.282095, places=3)
        self.assertEqual(tool.normalization(flat, 1, identity), [0, 0, 0, 0])
        lit = list(flat)
        lit[2] = lit[11] = lit[20] = 50.0
        up = tool.normalization(lit, 0, identity)
        self.assertGreater(up[2], 0)
        self.assertGreater(up[3] - up[2], 0, 'never negative on the dark side')


class Files(unittest.TestCase):
    def test_levels_are_written_largest_first_and_end_at_one_block(self):
        sizes = [16, 8, 4, 2, 1]
        texture = SimpleNamespace(encoding='bc6h', depth=2, flags=0x50, levels=lambda largest: [(s, s, struct.pack('<B', s) * (max(1, s // 4) ** 2 * 16 * 12)) for s in sizes if not largest or s <= largest])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'cubemaps.bin'
            row = tool.write_levels(texture, path, 8)
            self.assertEqual((row['width'], row['depth'], row['mips'], row['bytes']), (8, 12, 2, 12 * 16 * 5))
            self.assertEqual(path.read_bytes()[0], 8)
            sizes[1:] = []
            row = tool.write_levels(texture, path, 8)
            self.assertEqual((row['width'], row['mips']), (16, 1), 'a lightmap without smaller mips keeps its size')


if __name__ == '__main__':
    unittest.main()
