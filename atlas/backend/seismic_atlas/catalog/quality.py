"""Depth-quality diagnostics: detection of fixed / default-depth solutions.

Routine catalogs hold many hypocentres at analyst-fixed depths (AFAD 7 km,
EMSC/USGS 10 km, older bulletins 33 km). These create artificial horizontal
sheets in any density reconstruction. We detect them from the data itself: a
depth value whose frequency greatly exceeds the smooth local background of
the depth histogram is a quantisation spike.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.ndimage import median_filter

BIN_KM = 0.01


def detect_depth_spikes(depth_km: np.ndarray, ratio: float = 8.0, min_count: int = 50,
                        background_window_km: float = 3.0, max_halfwidth_km: float = 0.1) -> list[dict]:
    d = np.asarray(depth_km, float)
    d = d[np.isfinite(d) & (d >= 0) & (d < 200)]
    if d.size < 200:
        return []
    nb = int(200 / BIN_KM)
    hist = np.bincount(np.clip(np.round(d / BIN_KM).astype(int), 0, nb - 1), minlength=nb).astype(float)
    win = int(background_window_km / BIN_KM) | 1
    bg = median_filter(hist, size=win, mode="nearest")
    bg = np.maximum(bg, 1.0)
    peaks = np.where((hist >= ratio * bg) & (hist >= min_count))[0]
    spikes: list[dict] = []
    for p in peaks:
        if spikes and abs(p * BIN_KM - spikes[-1]["depth_km"]) <= max_halfwidth_km and hist[p] <= spikes[-1]["_h"]:
            continue
        # Expand while bins stay clearly above background (relocation jitter around the default).
        lo = hi = p
        hw = int(max_halfwidth_km / BIN_KM)
        while lo - 1 >= p - hw and hist[lo - 1] >= 3 * bg[lo - 1]:
            lo -= 1
        while hi + 1 <= p + hw and hist[hi + 1] >= 3 * bg[hi + 1]:
            hi += 1
        spikes.append({"depth_km": round(p * BIN_KM, 2), "lo_km": round((lo - 0.5) * BIN_KM, 3),
                       "hi_km": round((hi + 0.5) * BIN_KM, 3), "count": int(hist[lo:hi + 1].sum()),
                       "excess_ratio": round(float(hist[p] / bg[p]), 1), "_h": hist[p]})
    # Keep the strongest peak within each half-width cluster.
    merged: list[dict] = []
    for s in sorted(spikes, key=lambda s: -s["_h"]):
        if all(abs(s["depth_km"] - m["depth_km"]) > max_halfwidth_km for m in merged):
            merged.append(s)
    for s in merged:
        s.pop("_h", None)
    return sorted(merged, key=lambda s: s["depth_km"])


def flag_fixed_depths(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Set depth_fixed for events inside a per-source depth spike. Existing flags
    (e.g. USGS depthError == 0) are kept."""
    df = df.copy()
    report = {}
    for src, idx in df.groupby("source").groups.items():
        depths = df.loc[idx, "depth_km"].to_numpy()
        spikes = detect_depth_spikes(depths)
        mask = np.zeros(len(idx), bool)
        for s in spikes:
            mask |= (depths >= s["lo_km"]) & (depths <= s["hi_km"])
        df.loc[idx, "depth_fixed"] = df.loc[idx, "depth_fixed"].to_numpy() | mask
        report[str(src)] = {"spikes": spikes, "flagged": int(df.loc[idx, "depth_fixed"].sum()), "total": int(len(idx))}
    return df, report
