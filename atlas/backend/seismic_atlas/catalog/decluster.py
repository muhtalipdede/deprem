"""Gardner & Knopoff (1974) window declustering — offered for comparison only.

Window lengths use the original GK tabulation fit (as in ZMAP):
  distance  L(M) = 10^(0.1238 M + 0.983) km
  time      T(M) = 10^(0.032 M + 2.7389) days if M ≥ 6.5 else 10^(0.5409 M − 0.547)
Returns a boolean mask of events classified as mainshocks / background.
"""
from __future__ import annotations

import numpy as np


def gk_windows(m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    m = np.asarray(m, float)
    dist = 10 ** (0.1238 * m + 0.983)
    days = np.where(m >= 6.5, 10 ** (0.032 * m + 2.7389), 10 ** (0.5409 * m - 0.547))
    return dist, days


def gardner_knopoff(t_days: np.ndarray, x_km: np.ndarray, y_km: np.ndarray, mag: np.ndarray) -> np.ndarray:
    t = np.asarray(t_days, float)
    order_t = np.argsort(t, kind="stable")
    ts = t[order_t]
    xs, ys, ms = np.asarray(x_km)[order_t], np.asarray(y_km)[order_t], np.asarray(mag, float)[order_t]
    dist, days = gk_windows(np.nan_to_num(ms, nan=0.0))
    clustered = np.zeros(len(ts), bool)
    for i in np.argsort(-np.nan_to_num(ms, nan=-9), kind="stable"):
        if clustered[i]:
            continue
        lo = np.searchsorted(ts, ts[i] - days[i], "left")  # foreshocks within the same window
        hi = np.searchsorted(ts, ts[i] + days[i], "right")
        if hi - lo <= 1:
            continue
        sl = slice(lo, hi)
        near = np.hypot(xs[sl] - xs[i], ys[sl] - ys[i]) <= dist[i]
        smaller = ms[sl] <= ms[i]
        idx = np.arange(lo, hi)[near & smaller]
        clustered[idx[idx != i]] = True
    mainshock = np.empty(len(ts), bool)
    mainshock[order_t] = ~clustered
    return mainshock
