"""Earthquake-sequence extracts for the "story" (replay) mode.

Every number here is taken from the catalogue or from a cited empirical relation:

* the mainshock is the largest catalogued event within +-2 days / 120 km of a nominal
  date and place (the nominal values only locate the sequence; magnitudes are not typed in);
* the event window is a fixed space-time box around it (not a declustering result);
* rupture length and width come from Wells & Coppersmith (1994, all slip types);
  the strike is the horizontal principal axis of the first-week aftershocks (an
  inference, labelled as such). Nothing here forecasts anything.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from ..catalog.completeness import mc_maxc
from ..geo.projection import to_xy


@dataclass(frozen=True)
class SequenceSpec:
    id: str
    name_tr: str
    name_en: str
    date: str
    lon: float
    lat: float


SEQUENCES: list[SequenceSpec] = [
    SequenceSpec("izmit-1999", "1999 Gölcük (İzmit)", "1999 Gölcük (İzmit)", "1999-08-17", 29.9, 40.7),
    SequenceSpec("duzce-1999", "1999 Düzce", "1999 Düzce", "1999-11-12", 31.2, 40.8),
    SequenceSpec("van-2011", "2011 Van (Tabanlı)", "2011 Van (Tabanlı)", "2011-10-23", 43.4, 38.7),
    SequenceSpec("elazig-2020", "2020 Elazığ (Sivrice)", "2020 Elazığ (Sivrice)", "2020-01-24", 39.1, 38.4),
    SequenceSpec("izmir-2020", "2020 İzmir (Sisam)", "2020 İzmir (Samos)", "2020-10-30", 26.7, 37.9),
    SequenceSpec("kahramanmaras-2023", "2023 Kahramanmaraş", "2023 Kahramanmaraş", "2023-02-06", 37.0, 37.3),
    SequenceSpec("silivri-2025", "2025 Silivri (Marmara)", "2025 Silivri (Marmara)", "2025-04-23", 28.2, 40.8),
    SequenceSpec("sindirgi-2025", "2025 Sındırgı (Balıkesir)", "2025 Sındırgı (Balıkesir)", "2025-08-10", 28.1, 39.3),
]

DAYS_BEFORE = 365
DAYS_AFTER = 365


def wells_coppersmith(m: float) -> dict:
    """Subsurface rupture length and down-dip width, all slip types (WC94, Table 2A)."""
    return {"length_km": float(10 ** (-2.44 + 0.59 * m)), "width_km": float(10 ** (-1.01 + 0.32 * m)),
            "reference": "Wells & Coppersmith (1994), BSSA 84(4), RLD and RW, all slip types"}


def window_radius_km(m: float) -> float:
    """Spatial window: 1.5 x WC94 rupture length, at least 60 km."""
    return max(60.0, 1.5 * wells_coppersmith(m)["length_km"])


def plate_motion_at(lon: float, lat: float) -> dict:
    """Rigid-plate GPS velocities (Eurasia fixed) evaluated at the epicentre, and Anatolia relative to Arabia."""
    from ..geo.plates import plate_omegas, velocity_en, REFERENCES
    om = plate_omegas()
    def v(w):
        ve, vn = velocity_en(w, np.array([lon]), np.array([lat]))
        ve, vn = float(ve[0]), float(vn[0])
        return {"ve_mm_yr": round(ve, 1), "vn_mm_yr": round(vn, 1), "speed_mm_yr": round(float(np.hypot(ve, vn)), 1),
                "azimuth_deg": round(float(np.degrees(np.arctan2(ve, vn)) % 360), 0)}
    return {"frame": "Eurasia fixed", "AT": v(om["AT"]), "AR": v(om["AR"]), "AT_rel_AR": v(om["AT"] - om["AR"]),
            "reference": REFERENCES["poles"], "note": "rigid-plate model evaluated at the epicentre, not a station measurement"}


def _dist_km(x, y, x0, y0):
    return np.hypot(x - x0, y - y0)


def _principal_strike(x: np.ndarray, y: np.ndarray) -> tuple[float, float, np.ndarray] | None:
    if len(x) < 20:
        return None
    xy = np.column_stack([x, y])
    c = xy.mean(0)
    w, v = np.linalg.eigh(np.cov((xy - c).T))
    major = v[:, 1]
    # map x/y (east/north in TR-LCC) to an azimuth clockwise from north, folded to [0, 180)
    az = float(np.degrees(np.arctan2(major[0], major[1])) % 180.0)
    elong = float(np.sqrt(w[1] / max(w[0], 1e-9)))
    return az, elong, c


def extract_sequence(df: pd.DataFrame, spec: SequenceSpec) -> tuple[dict, pd.DataFrame] | None:
    t0 = pd.Timestamp(spec.date, tz="UTC")
    x, y = to_xy(df["longitude"].to_numpy(float), df["latitude"].to_numpy(float))
    x0, y0 = to_xy(np.array([spec.lon]), np.array([spec.lat]))
    near = (df["time"] >= t0 - pd.Timedelta(days=2)) & (df["time"] <= t0 + pd.Timedelta(days=3)) \
        & (_dist_km(x, y, x0[0], y0[0]) <= 120)
    cand = df[near.to_numpy()]
    if cand.empty:
        return None
    main = cand.loc[cand["magnitude"].idxmax()]
    mx, my = to_xy(np.array([main["longitude"]]), np.array([main["latitude"]]))
    mx, my = float(mx[0]), float(my[0])
    R = window_radius_km(float(main["magnitude"]))
    tm = main["time"]
    win = (df["time"] >= tm - pd.Timedelta(days=DAYS_BEFORE)) & (df["time"] <= tm + pd.Timedelta(days=DAYS_AFTER)) \
        & (_dist_km(x, y, mx, my) <= R)
    ev = df[win.to_numpy()].copy()
    ev["dt_s"] = (ev["time"] - tm).dt.total_seconds()
    ev = ev.sort_values("dt_s", kind="stable")
    ex, ey = to_xy(ev["longitude"].to_numpy(float), ev["latitude"].to_numpy(float))

    after = ev["dt_s"].to_numpy() > 0
    wk = after & (ev["dt_s"].to_numpy() <= 7 * 86400)
    rupture = None
    ps = _principal_strike(ex[wk], ey[wk])
    wc = wells_coppersmith(float(main["magnitude"]))
    if ps is not None:
        az, elong, c = ps
        rupture = {**wc, "strike_deg": az, "elongation": elong, "center_xy_km": [float(c[0]), float(c[1])],
                   "strike_source": "principal horizontal axis of first-week aftershocks (inferred)",
                   "strike_reliable": bool(elong >= 1.8)}

    mags = ev["magnitude"].to_numpy(float)
    big = ev[(ev["magnitude"] >= max(5.0, float(main["magnitude"]) - 1.5))]
    def _ev(r):
        rx, ry = to_xy(np.array([r["longitude"]]), np.array([r["latitude"]]))
        return {"time": r["time"].isoformat(), "dt_s": float((r["time"] - tm).total_seconds()),
                "magnitude": float(r["magnitude"]), "lon": float(r["longitude"]), "lat": float(r["latitude"]),
                "depth_km": float(r["depth_km"]), "depth_fixed": bool(r["depth_fixed"]),
                "x_km": float(rx[0]), "y_km": float(ry[0]), "source": str(r["source"]),
                "place": None if pd.isna(r.get("region_name")) else str(r.get("region_name"))}
    pre = ev["dt_s"].to_numpy() < 0
    meta = {
        "id": spec.id, "name": {"tr": spec.name_tr, "en": spec.name_en},
        "mainshock": _ev(main), "major_events": [_ev(r) for _, r in big.iterrows()],
        "window": {"days_before": DAYS_BEFORE, "days_after": DAYS_AFTER, "radius_km": R,
                   "definition": "fixed space-time box around the mainshock; not a declustering result"},
        "n_events": int(len(ev)), "n_before": int(pre.sum()), "n_after": int(after.sum()),
        "n_after_1d": int((after & (ev["dt_s"].to_numpy() <= 86400)).sum()),
        "max_before": float(mags[pre].max()) if pre.any() else None,
        "max_after": float(mags[after & (ev["event_id"] != main["event_id"]).to_numpy()].max()) if after.any() else None,
        "mc_after": float(mc_maxc(mags[after])) if after.sum() >= 50 else None,
        "mc_before": float(mc_maxc(mags[pre])) if pre.sum() >= 50 else None,
        "fixed_depth_fraction": float(ev["depth_fixed"].mean()) if len(ev) else None,
        "sources": sorted(ev["source"].astype(str).unique().tolist()),
        "rupture_estimate": rupture,
        "center_xy_km": [mx, my],
        "plate_motion": plate_motion_at(float(main["longitude"]), float(main["latitude"])),
    }
    return meta, ev
