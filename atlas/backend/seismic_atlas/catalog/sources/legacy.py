"""Import the repository's historical AFAD export (datas/data.csv, 1990–2023).

The legacy file was retrieved from AFAD's former EventData endpoint by the
original application. It stores depth as a negative number and has no event
identifiers, magnitude types or uncertainties; identifiers are derived from
origin time and coordinates so imports are idempotent.
"""
from __future__ import annotations

import hashlib
from pathlib import Path

import pandas as pd

from ..schema import conform


def _id(row) -> str:
    raw = f"{row.date}|{row.latitude:.4f}|{row.longitude:.4f}|{row.magnitude:.1f}"
    return "afad-legacy:" + hashlib.sha1(raw.encode()).hexdigest()[:16]


def load_legacy_afad_csv(path: str | Path) -> pd.DataFrame:
    df = pd.read_csv(path)
    ids = [_id(r) for r in df.itertuples(index=False)]
    # AFAD event times in the legacy export are UTC (ISO strings without zone).
    out = pd.DataFrame({
        "event_id": ids,
        "time": pd.to_datetime(df["date"], utc=True, errors="coerce"),
        "latitude": df["latitude"], "longitude": df["longitude"],
        "depth_km": -pd.to_numeric(df["depth"], errors="coerce"),
        "magnitude": df["magnitude"], "source": "afad-legacy", "region_name": df.get("address"),
    })
    return conform(out)
