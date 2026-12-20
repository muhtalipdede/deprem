"""Catalog completeness (Mc) and Gutenberg–Richter b-value diagnostics.

Mc: maximum-curvature estimate (Wiemer & Wyss 2000) with the customary +0.2
correction (Woessner & Wiemer 2005). b-value: Aki (1965) maximum likelihood
with Utsu's binning correction.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def mc_maxc(mags: np.ndarray, dm: float = 0.1, correction: float = 0.2) -> float:
    m = np.asarray(mags, float)
    m = m[np.isfinite(m)]
    if m.size < 50:
        return float("nan")
    bins = np.round(m / dm) * dm
    vals, counts = np.unique(np.round(bins, 3), return_counts=True)
    return float(vals[np.argmax(counts)] + correction)


def b_value(mags: np.ndarray, mc: float, dm: float = 0.1) -> tuple[float, float, int]:
    m = np.asarray(mags, float)
    m = m[np.isfinite(m) & (m >= mc - dm / 2)]
    n = m.size
    if n < 50:
        return float("nan"), float("nan"), int(n)
    b = np.log10(np.e) / (m.mean() - (mc - dm / 2))
    sigma = 2.3 * b ** 2 * np.sqrt(((m - m.mean()) ** 2).sum() / (n * (n - 1)))  # Shi & Bolt (1982)
    return float(b), float(sigma), int(n)


def completeness_report(df: pd.DataFrame) -> dict:
    out = {"overall": {}, "by_year": [], "by_source": {}}
    if df.empty:
        return out
    mc = mc_maxc(df["magnitude"].to_numpy())
    b, sb, n = b_value(df["magnitude"].to_numpy(), mc) if np.isfinite(mc) else (np.nan, np.nan, 0)
    out["overall"] = {"mc": mc, "b": b, "b_sigma": sb, "n_above_mc": n, "n": int(len(df))}
    years = df["time"].dt.year
    for yr, g in df.groupby(years):
        m = mc_maxc(g["magnitude"].to_numpy())
        out["by_year"].append({"year": int(yr), "n": int(len(g)), "mc": m,
                               "fixed_depth_fraction": float(g["depth_fixed"].mean())})
    for src, g in df.groupby("source"):
        out["by_source"][str(src)] = {"n": int(len(g)), "mc": mc_maxc(g["magnitude"].to_numpy()),
                                      "start": g["time"].min().isoformat(), "end": g["time"].max().isoformat(),
                                      "fixed_depth_fraction": float(g["depth_fixed"].mean())}
    return out
