"""Extract Florida from the official U.S. Census state-boundary KML.

Usage:
    python scripts/convert_census_florida_kml.py input.kml public/data/florida.geo.json
"""

from __future__ import annotations

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


KML = {"k": "http://www.opengis.net/kml/2.2"}


def parse_coordinates(text: str) -> list[list[float]]:
    return [
        [float(parts[0]), float(parts[1])]
        for token in text.split()
        if len(parts := token.split(",")) >= 2
    ]


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Expected input KML and output GeoJSON paths")

    source = Path(sys.argv[1])
    destination = Path(sys.argv[2])
    root = ET.parse(source).getroot()

    florida = None
    for placemark in root.findall(".//k:Placemark", KML):
        attributes = {
            item.attrib.get("name"): item.text
            for item in placemark.findall(".//k:SimpleData", KML)
        }
        if attributes.get("STUSPS") == "FL":
            florida = placemark
            break

    if florida is None:
        raise RuntimeError("Florida was not found in the supplied Census KML")

    polygons: list[list[list[list[float]]]] = []
    for polygon in florida.findall(".//k:Polygon", KML):
        outer = polygon.find("k:outerBoundaryIs/k:LinearRing/k:coordinates", KML)
        if outer is None or not outer.text:
            continue

        rings = [parse_coordinates(outer.text)]
        for inner in polygon.findall("k:innerBoundaryIs/k:LinearRing/k:coordinates", KML):
            if inner.text:
                rings.append(parse_coordinates(inner.text))
        polygons.append(rings)

    feature_collection = {
        "type": "FeatureCollection",
        "name": "Florida",
        "source": "U.S. Census Bureau 2024 Cartographic Boundary Files, 1:500,000",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "STATEFP": "12",
                    "STUSPS": "FL",
                    "NAME": "Florida",
                },
                "geometry": {
                    "type": "MultiPolygon",
                    "coordinates": polygons,
                },
            }
        ],
    }

    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(
        json.dumps(feature_collection, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(polygons)} Florida polygons to {destination}")


if __name__ == "__main__":
    main()
