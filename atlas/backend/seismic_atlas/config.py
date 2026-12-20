"""Central configuration: study region, projection, paths."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parent
BACKEND_ROOT = PACKAGE_ROOT.parent
ATLAS_ROOT = BACKEND_ROOT.parent
REPO_ROOT = ATLAS_ROOT.parent


@dataclass(frozen=True)
class Region:
    """Geographic bounding box in WGS84 degrees."""

    min_lon: float
    min_lat: float
    max_lon: float
    max_lat: float

    def contains(self, lon, lat):
        return (lon >= self.min_lon) & (lon <= self.max_lon) & (lat >= self.min_lat) & (lat <= self.max_lat)

    def as_tuple(self) -> tuple[float, float, float, float]:
        return (self.min_lon, self.min_lat, self.max_lon, self.max_lat)


# Study region: Türkiye plus the surrounding plate-boundary systems
# (Aegean / Hellenic arc north flank, Cyprus arc, northern Dead Sea Transform,
# Caucasus front, Zagros-Bitlis junction).
STUDY_REGION = Region(min_lon=24.0, min_lat=33.5, max_lon=46.0, max_lat=43.5)

# Lambert Conformal Conic with standard parallels bracketing Türkiye.
# Linear scale error stays below ~0.25 % across 34–43°N, which is far below
# epicentral location uncertainty. Units: kilometres.
PROJECTION_NAME = "TR-LCC (Lambert Conformal Conic, φ1=37°N, φ2=41°N, φ0=39°N, λ0=35°E, WGS84, km)"
PROJECTION_PROJ4 = "+proj=lcc +lat_1=37 +lat_2=41 +lat_0=39 +lon_0=35 +x_0=0 +y_0=0 +datum=WGS84 +units=km +no_defs"

# Vertical reference: z = 0 is mean sea level. Hypocentral depths from AFAD,
# EMSC and USGS are treated as kilometres below sea level (USGS documents depth
# relative to the WGS84 geoid ≈ MSL); terrain elevations (Terrarium/SRTM-derived)
# are metres above MSL. The residual datum mismatch (≤ 2–3 km where catalogs
# reference depth to local surface) is smaller than typical depth uncertainty
# and is documented rather than corrected.
VERTICAL_DATUM = "Mean sea level (z = 0); z positive up; hypocentre z = -depth_km"

ALLOWED_EXAGGERATIONS = (1, 2, 5, 10, 20)
DEFAULT_EXAGGERATION = 5


def data_dir() -> Path:
    p = Path(os.environ.get("SEISMIC_ATLAS_DATA", ATLAS_ROOT / "data"))
    p.mkdir(parents=True, exist_ok=True)
    return p


def cache_dir() -> Path:
    p = Path(os.environ.get("SEISMIC_ATLAS_CACHE", data_dir() / "cache"))
    p.mkdir(parents=True, exist_ok=True)
    return p


def catalog_path() -> Path:
    return data_dir() / "catalog.parquet"
