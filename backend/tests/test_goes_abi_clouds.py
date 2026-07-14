from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from netCDF4 import Dataset

from app.config import Settings
from app.goes_abi_clouds import GOESABICloudService, _token_datetime


class GOESABICloudServiceTests(unittest.TestCase):
    def settings(self) -> Settings:
        with patch.dict(
            os.environ,
            {
                "GOES_ABI_GRID_WIDTH": "40",
                "GOES_ABI_GRID_HEIGHT": "36",
                "GOES_ABI_BUFFER_KM": "20",
            },
            clear=False,
        ):
            return Settings.from_environment()

    def create_fixture(self, path: Path, variable_name: str, value: float) -> None:
        with Dataset(path, mode="w") as dataset:
            dataset.createDimension("y", 120)
            dataset.createDimension("x", 160)
            x = dataset.createVariable("x", "f4", ("x",))
            y = dataset.createVariable("y", "f4", ("y",))
            x[:] = np.linspace(-0.11, 0.05, 160)
            y[:] = np.linspace(0.14, 0.03, 120)
            projection = dataset.createVariable("goes_imager_projection", "i4")
            projection.longitude_of_projection_origin = -75.0
            projection.perspective_point_height = 35_786_023.0
            projection.semi_major_axis = 6_378_137.0
            projection.semi_minor_axis = 6_356_752.31414
            data = dataset.createVariable(variable_name, "f4", ("y", "x"))
            quality = dataset.createVariable("DQF", "u1", ("y", "x"))
            values = np.full((120, 160), value, dtype=np.float32)
            if variable_name == "CMI":
                values[28:92, 52:118] = 214.0
            else:
                values[28:92, 52:118] = 15_200.0
            data[:, :] = values
            quality[:, :] = np.zeros((120, 160), dtype=np.uint8)

    def test_extracts_masked_density_and_height_field(self) -> None:
        service = GOESABICloudService(self.settings())
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            cmip = root / "c13.nc"
            height = root / "acha.nc"
            self.create_fixture(cmip, "CMI", 294.0)
            self.create_fixture(height, "HT", 800.0)
            snapshot = service.extract_files(
                cmip,
                height,
                "OR_ABI-L2-CMIPC-M6C13_G19_s20261950331177_e.nc",
                "OR_ABI-L2-ACHAC-M6_G19_s20261950331177_e.nc",
            )

        self.assertEqual(snapshot["source"], "goes-abi")
        self.assertEqual(snapshot["width"], 40)
        self.assertEqual(snapshot["height"], 36)
        self.assertEqual(len(snapshot["density"]), 40 * 36)
        self.assertEqual(len(snapshot["topHeightMeters"]), 40 * 36)
        self.assertGreater(snapshot["populatedPoints"], 0)
        self.assertGreater(max(snapshot["density"]), 0.15)
        self.assertGreater(max(snapshot["topHeightMeters"]), 10_000)
        self.assertEqual(min(snapshot["density"]), 0.0)

    def test_parses_scan_timestamp(self) -> None:
        observed = _token_datetime("2026195033117")
        self.assertEqual(observed.year, 2026)
        self.assertEqual(observed.timetuple().tm_yday, 195)
        self.assertEqual(observed.hour, 3)
        self.assertEqual(observed.minute, 31)


if __name__ == "__main__":
    unittest.main()
