"""Cross-catalog deduplication.

Two solutions are the same earthquake when their origin times differ by
≤ dt seconds and epicentres by ≤ dr km (and magnitudes by ≤ dm when both are
known). The solution from the higher-priority (regional) catalog is kept, and
the identifiers of merged duplicates are recorded for provenance.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.spatial import cKDTree

from ..geo.projection import to_xy
from .schema import SOURCE_PRIORITY


def deduplicate(df: pd.DataFrame, dt_s: float = 16.0, dr_km: float = 50.0, dm: float = 1.0) -> tuple[pd.DataFrame, dict]:
    if df.empty:
        return df, {"removed": 0}
    df = df.copy()
    df["_prio"] = df["source"].map(SOURCE_PRIORITY).fillna(9).astype(int)
    df = df.sort_values(["_prio", "time"]).reset_index(drop=True)
    x, y = to_xy(df["longitude"].to_numpy(), df["latitude"].to_numpy())
    t = (df["time"].astype("int64").to_numpy() / 1e9)
    # Scaled space: a unit ball covers (dt, dr) jointly; exact checks follow.
    pts = np.column_stack([t / dt_s, x / dr_km, y / dr_km])
    tree = cKDTree(pts)
    pairs = tree.query_pairs(r=np.sqrt(2.0), output_type="ndarray")
    removed = np.zeros(len(df), bool)
    if len(pairs):
        i, j = pairs[:, 0], pairs[:, 1]
        same_src = df["source"].to_numpy()[i] == df["source"].to_numpy()[j]
        mi, mj = df["magnitude"].to_numpy()[i], df["magnitude"].to_numpy()[j]
        ok = (~same_src & (np.abs(t[i] - t[j]) <= dt_s) & (np.hypot(x[i] - x[j], y[i] - y[j]) <= dr_km)
              & ~(np.isfinite(mi) & np.isfinite(mj) & (np.abs(mi - mj) > dm)))
        i, j = i[ok], j[ok]
        prio = df["_prio"].to_numpy()
        # Rows are sorted by priority so the lower index is preferred (ties: earlier in list).
        keep_i = (prio[i] < prio[j]) | ((prio[i] == prio[j]) & (i < j))
        loser = np.where(keep_i, j, i)
        winner = np.where(keep_i, i, j)
        order = np.argsort(prio[winner], kind="stable")
        for w, l in zip(winner[order], loser[order]):
            if not removed[w]:
                removed[l] = True
    report = {"removed": int(removed.sum()),
              "removed_by_source": df.loc[removed, "source"].value_counts().to_dict()}
    return df.loc[~removed].drop(columns="_prio").reset_index(drop=True), report
