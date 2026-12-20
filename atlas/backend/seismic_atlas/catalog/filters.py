"""Catalog filtering and conversion to projected event sets."""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd

from ..geo.projection import to_xy
from ..recon.kde import EventSet

EPOCH = pd.Timestamp("1970-01-01", tz="UTC")


@dataclass
class CatalogFilter:
    start: str | None = None      # ISO date
    end: str | None = None
    min_magnitude: float | None = None
    max_magnitude: float | None = None
    min_depth_km: float | None = None
    max_depth_km: float | None = None
    sources: list[str] | None = None
    bbox: tuple[float, float, float, float] | None = None  # lon/lat (min_lon, min_lat, max_lon, max_lat)
    exclude_fixed_depth: bool = False
    declustered: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


def apply_filter(df: pd.DataFrame, f: CatalogFilter) -> pd.DataFrame:
    m = pd.Series(True, index=df.index)
    if f.start:
        m &= df["time"] >= pd.Timestamp(f.start, tz="UTC")
    if f.end:
        m &= df["time"] <= pd.Timestamp(f.end, tz="UTC") + pd.Timedelta(days=1) - pd.Timedelta(seconds=1) \
            if len(f.end) <= 10 else df["time"] <= pd.Timestamp(f.end, tz="UTC")
    if f.min_magnitude is not None:
        m &= df["magnitude"] >= f.min_magnitude
    if f.max_magnitude is not None:
        m &= df["magnitude"] <= f.max_magnitude
    if f.min_depth_km is not None:
        m &= df["depth_km"] >= f.min_depth_km
    if f.max_depth_km is not None:
        m &= df["depth_km"] <= f.max_depth_km
    if f.sources:
        m &= df["source"].isin(f.sources)
    if f.bbox:
        a, b, c, d = f.bbox
        m &= df["longitude"].between(a, c) & df["latitude"].between(b, d)
    if f.exclude_fixed_depth:
        m &= ~df["depth_fixed"]
    out = df.loc[m]
    if f.declustered and len(out):
        from .decluster import gardner_knopoff
        x, y = to_xy(out["longitude"].to_numpy(), out["latitude"].to_numpy())
        keep = gardner_knopoff(days_since_epoch(out["time"]), x, y, out["magnitude"].to_numpy())
        out = out.loc[keep]
    return out.reset_index(drop=True)


def days_since_epoch(t: pd.Series) -> np.ndarray:
    return ((t - EPOCH).dt.total_seconds() / 86400.0).to_numpy()


def to_event_set(df: pd.DataFrame) -> EventSet:
    x, y = to_xy(df["longitude"].to_numpy(), df["latitude"].to_numpy())
    xyz = np.column_stack([x, y, -df["depth_km"].to_numpy(float)])
    return EventSet(xyz=xyz, magnitude=df["magnitude"].to_numpy(float), t_days=days_since_epoch(df["time"]),
                    h_unc=df["horizontal_uncertainty_km"].to_numpy(float),
                    v_unc=df["depth_uncertainty_km"].to_numpy(float),
                    depth_fixed=df["depth_fixed"].to_numpy(bool), ids=df["event_id"].to_numpy(str))
