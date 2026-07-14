from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from netCDF4 import Dataset

from app.config import Settings
from app.goes_glm import GOESGLMProvider, _key_start_token


class GOESGLMProviderTests(unittest.TestCase):
    def settings(self) -> Settings:
        with patch.dict(
            os.environ,
            {
                "LIGHTNING_MODE": "real",
                "LIGHTNING_REAL_PROVIDER": "goes-glm",
                "LIGHTNING_REAL_BUFFER_KM": "20",
            },
            clear=False,
        ):
            return Settings.from_environment()

    def create_fixture(self, path: Path) -> None:
        with Dataset(path, mode="w") as dataset:
            dataset.createDimension("number_of_flashes", 6)
            flash_id = dataset.createVariable("flash_id", "i4", ("number_of_flashes",))
            flash_lat = dataset.createVariable("flash_lat", "f4", ("number_of_flashes",))
            flash_lon = dataset.createVariable("flash_lon", "f4", ("number_of_flashes",))
            flash_time = dataset.createVariable(
                "flash_time_offset_of_first_event",
                "f8",
                ("number_of_flashes",),
            )
            flash_energy = dataset.createVariable(
                "flash_energy",
                "f8",
                ("number_of_flashes",),
            )
            flash_time.units = "seconds since 2026-07-14 01:00:00"
            flash_time.calendar = "standard"
            flash_id[:] = [101, 102, 103, 104, 105, 106]
            flash_lat[:] = [28.5383, 25.7617, 33.7490, 39.7392, 21.3069, np.nan]
            flash_lon[:] = [-81.3792, -80.1918, -84.3880, -104.9903, -157.8583, -81.0]
            flash_time[:] = [0, 1, 2, 3, 4, 5]
            flash_energy[:] = [1e-15, 4e-15, 2e-15, 3e-15, 2e-15, 3e-15]

    def test_extracts_flash_level_events_and_deduplicates(self) -> None:
        provider = GOESGLMProvider(self.settings())
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / "glm.nc"
            self.create_fixture(fixture)
            first = provider.extract_file(fixture, "GLM-L2-LCFA/test.nc")
            second = provider.extract_file(fixture, "GLM-L2-LCFA/test.nc")

        events, received, rejected, duplicates = first
        self.assertEqual(received, 6)
        self.assertEqual(rejected, 2)
        self.assertEqual(duplicates, 0)
        self.assertEqual(len(events), 4)
        self.assertTrue(all(event.source == "goes-glm" for event in events))
        self.assertTrue(all(event.intensity is not None for event in events))
        self.assertTrue(all(event.energy is not None for event in events))

        second_events, _, second_rejected, second_duplicates = second
        self.assertEqual(second_events, [])
        self.assertEqual(second_rejected, 2)
        self.assertEqual(second_duplicates, 4)

    def test_parses_goes_file_start_token(self) -> None:
        key = (
            "GLM-L2-LCFA/2026/195/01/"
            "OR_GLM-L2-LCFA_G19_s20261950100000_e20261950100200_c20261950100230.nc"
        )
        self.assertEqual(_key_start_token(key), "2026195010000")


if __name__ == "__main__":
    unittest.main()
