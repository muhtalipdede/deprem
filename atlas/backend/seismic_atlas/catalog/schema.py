"""Canonical earthquake catalog schema."""
from __future__ import annotations

import numpy as np
import pandas as pd

COLUMNS: dict[str, str] = {
    "event_id": "string",            # source-qualified unique identifier, e.g. "afad:123456"
    "time": "datetime64[ns, UTC]",
    "latitude": "float64",
    "longitude": "float64",
    "depth_km": "float64",           # positive down, km below sea level
    "magnitude": "float64",
    "mag_type": "string",
    "horizontal_uncertainty_km": "float64",  # NaN when the source does not provide it
    "depth_uncertainty_km": "float64",       # NaN when the source does not provide it
    "source": "string",              # afad | kandilli | emsc | usgs | afad-legacy
    "focal_mechanism": "string",     # JSON {"strike":..,"dip":..,"rake":..} or <NA>
    "depth_fixed": "bool",           # flagged as a fixed / default-depth solution
    "region_name": "string",
}

SOURCES = ("afad", "afad-legacy", "kandilli", "emsc", "usgs")
# Priority used during cross-catalog deduplication: regional catalogs first,
# because they have lower completeness magnitude inside Türkiye.
SOURCE_PRIORITY = {"afad": 0, "afad-legacy": 1, "kandilli": 2, "emsc": 3, "usgs": 4}
SOURCE_CODES = {name: i for i, name in enumerate(SOURCES)}


def empty_frame() -> pd.DataFrame:
    return conform(pd.DataFrame({c: [] for c in COLUMNS}))


def conform(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy with exactly the canonical columns and dtypes."""
    out = pd.DataFrame(index=df.index)
    for col, dtype in COLUMNS.items():
        if col in df.columns:
            s = df[col]
        elif dtype == "bool":
            s = pd.Series(False, index=df.index)
        elif dtype.startswith("float"):
            s = pd.Series(np.nan, index=df.index)
        else:
            s = pd.Series(pd.NA, index=df.index)
        if dtype.startswith("datetime64"):
            s = pd.to_datetime(s, utc=True, errors="coerce")
        elif dtype == "bool":
            s = s.fillna(False).astype(bool)
        elif dtype.startswith("float"):
            s = pd.to_numeric(s, errors="coerce").astype("float64")
        else:
            s = s.astype("string")
        out[col] = s
    return out.reset_index(drop=True)
