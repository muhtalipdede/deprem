"""Geographic ⇄ metric coordinate transforms.

All scientific computation happens in projected kilometres (X easting,
Y northing, Z = -depth). Latitude/longitude degrees are never used as
Cartesian distances.
"""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from pyproj import CRS, Transformer

from ..config import PROJECTION_NAME, PROJECTION_PROJ4, VERTICAL_DATUM


@lru_cache(maxsize=1)
def crs() -> CRS:
    return CRS.from_proj4(PROJECTION_PROJ4)


@lru_cache(maxsize=1)
def _fwd() -> Transformer:
    return Transformer.from_crs("EPSG:4326", crs(), always_xy=True)


@lru_cache(maxsize=1)
def _inv() -> Transformer:
    return Transformer.from_crs(crs(), "EPSG:4326", always_xy=True)


def to_xy(lon, lat):
    """Project lon/lat (degrees, WGS84) to x/y kilometres."""
    x, y = _fwd().transform(np.asarray(lon, dtype=float), np.asarray(lat, dtype=float))
    return np.asarray(x), np.asarray(y)


def to_lonlat(x, y):
    lon, lat = _inv().transform(np.asarray(x, dtype=float), np.asarray(y, dtype=float))
    return np.asarray(lon), np.asarray(lat)


def to_xyz(lon, lat, depth_km):
    """Hypocentre → (x, y, z) km with z = -depth (z up, sea level = 0)."""
    x, y = to_xy(lon, lat)
    return np.column_stack([x, y, -np.asarray(depth_km, dtype=float)])


def projection_metadata() -> dict:
    return {
        "name": PROJECTION_NAME,
        "proj4": PROJECTION_PROJ4,
        "wkt": crs().to_wkt(),
        "units": {"x": "km (easting)", "y": "km (northing)", "z": "km (up; hypocentre z = -depth)"},
        "vertical_datum": VERTICAL_DATUM,
    }
