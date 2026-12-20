"""Record-level validation. Invalid records are dropped and counted, never repaired."""
from __future__ import annotations

import pandas as pd

from ..config import STUDY_REGION, Region


def validate(df: pd.DataFrame, region: Region = STUDY_REGION,
             now: pd.Timestamp | None = None) -> tuple[pd.DataFrame, dict]:
    now = now or pd.Timestamp.now(tz="UTC")
    checks = {
        "missing_time": df["time"].isna(),
        "future_time": df["time"] > now + pd.Timedelta(hours=1),
        "missing_coordinates": df["latitude"].isna() | df["longitude"].isna(),
        "outside_region": ~region.contains(df["longitude"], df["latitude"]),
        "missing_depth": df["depth_km"].isna(),
        "implausible_depth": (df["depth_km"] < -10) | (df["depth_km"] > 700),
        "missing_magnitude": df["magnitude"].isna(),
        "implausible_magnitude": (df["magnitude"] < -2) | (df["magnitude"] > 10),
        "duplicate_id": df["event_id"].duplicated(keep="last"),
    }
    bad = pd.Series(False, index=df.index)
    report = {}
    for name, mask in checks.items():
        mask = mask.fillna(True) if name.startswith("missing") else mask.fillna(False)
        newly = mask & ~bad
        report[name] = int(newly.sum())
        bad |= mask
    report["accepted"] = int((~bad).sum())
    return df.loc[~bad].reset_index(drop=True), report
