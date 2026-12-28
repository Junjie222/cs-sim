"""Run with the Python installed by map setup, e.g. python tests/test_hdr_image.py."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "cs2"))

import cv2
import numpy as np
from hdr_image import read_hdr


class HdrImageTest(unittest.TestCase):
    def test_unicode_temp_and_work_folders(self):
        before = Path.cwd()
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder) / "Komputer wspólny" / "测试"
            work.mkdir(parents=True)
            pixels = np.full((8, 8, 3), 3.5, dtype=np.float32)
            path = work / "irradiance.exr"
            try:
                os.chdir(work)
                self.assertTrue(cv2.imwrite(path.name, pixels))
            finally:
                os.chdir(before)
            with patch.dict(os.environ, {"TEMP": str(work), "TMP": str(work)}):
                np.testing.assert_array_equal(read_hdr(path), pixels)
                self.assertEqual(Path.cwd(), before)
                with self.assertRaises(FileNotFoundError):
                    read_hdr(work / "missing" / path.name)
                self.assertEqual(Path.cwd(), before)


if __name__ == "__main__":
    unittest.main()
