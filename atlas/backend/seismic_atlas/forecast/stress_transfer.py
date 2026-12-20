"""Per-sequence Coulomb stress transfer products for the atlas.

Source model (simplified, labelled as such in the client):
  * GEM fault traces resampled every 4 km; a trace point counts as ruptured when at least
    N first-week aftershocks (M >= Mc) lie within 6 km of it (horizontal distance);
  * contiguous ruptured points become rectangular patches with the GEM dip, rake and
    seismogenic depth range;
  * uniform slip scaled so the total moment equals the catalogued magnitudes of the
    mainshock and other M >= Mmain - 1 events in the first week (Mw assumed ~ catalogue M);
  * if no GEM trace qualifies, one plane from the Wells & Coppersmith size and the
    aftershock principal axis, with the nearest GEM fault's dip and rake.
Receivers: GEM faults near the sequence, resolved on their own geometry at mid seismogenic
depth; a map slice at 10 km depth resolved on the mainshock's own mechanism; and the
catalogued aftershock hypocentres (validation statistic).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..geo.projection import to_xy
from .coulomb import Patch, dcfs, moment_nm, scale_slip

STEP_KM = 4.0
NEAR_KM = 6.0
MIN_AFTERSHOCKS = 6


def resample(line: np.ndarray, step=STEP_KM) -> np.ndarray:
    seg = np.hypot(*np.diff(line, axis=0).T)
    s = np.concatenate([[0], np.cumsum(seg)])
    if s[-1] < step:
        return line[[0, -1]] if len(line) > 1 else line
    q = np.arange(0, s[-1] + 1e-6, step)
    return np.column_stack([np.interp(q, s, line[:, 0]), np.interp(q, s, line[:, 1])])


def _fault_params(f):
    st = (f.get("slip_type") or "").lower()
    dip = f.get("dip") or (90.0 if ("dextral" in st or "sinistral" in st) else 60.0)
    rake = f.get("rake")
    default = {"dextral": 180.0, "dextral-normal": -150.0, "dextral-reverse": 150.0, "sinistral": 0.0,
               "sinistral-normal": -30.0, "sinistral-reverse": 30.0, "normal": -90.0, "reverse": 90.0}.get(st, 90.0)
    lateral_ok = rake is not None and not (st.startswith("dextral") and abs(((rake + 180) % 360) - 180) < 90) \
        and not (st.startswith("sinistral") and abs(((rake + 180) % 360) - 180) > 90)
    if not lateral_ok:
        # 27 GEM records label a fault dextral but carry a left-lateral rake; trust the slip type in that case
        rake = default
    up = f.get("upper_seis_depth_km") or 0.0
    lo = f.get("lower_seis_depth_km") or 15.0
    return float(dip), float(rake), float(up), float(max(lo, up + 5))


def build_sources(meta: dict, ev: pd.DataFrame, faults: list[dict]):
    mc = max(meta.get("mc_after") or 2.0, 2.0)
    dt = ev["dt_s"].to_numpy()
    wk = (dt > 0) & (dt <= 7 * 86400) & (ev["magnitude"].to_numpy() >= mc)
    ax, ay = to_xy(ev["longitude"].to_numpy(float)[wk], ev["latitude"].to_numpy(float)[wk])
    cx, cy = meta["center_xy_km"]
    R = meta["window"]["radius_km"]
    patches: list[Patch] = []
    if len(ax) >= 20:
        from scipy.spatial import cKDTree
        tree = cKDTree(np.column_stack([ax, ay]))
        for f in faults:
            dip, rake, up, lo = _fault_params(f)
            if (f.get("slip_type") or "").startswith("Subduction"):
                continue
            for ln in f["lines"]:
                pts = resample(np.asarray(ln, float))
                if len(pts) < 2 or np.min(np.hypot(pts[:, 0] - cx, pts[:, 1] - cy)) > R + 20:
                    continue
                counts = np.array([len(c) for c in tree.query_ball_point(pts, NEAR_KM)])
                hit = counts >= MIN_AFTERSHOCKS
                for i in range(len(pts) - 1):
                    if not (hit[i] and hit[i + 1]):
                        continue
                    (x0, y0), (x1, y1) = pts[i], pts[i + 1]
                    L = float(np.hypot(x1 - x0, y1 - y0))
                    if L < 0.5:
                        continue
                    strike = float(np.degrees(np.arctan2(x1 - x0, y1 - y0)) % 360)
                    W = (lo - up) / np.sin(np.radians(dip))
                    patches.append(Patch((x0 + x1) / 2, (y0 + y1) / 2, up, strike, dip, L, float(W), rake, fault_id=f.get("id")))
    method = "gem_traces_near_aftershocks"
    from ..story.sequences import wells_coppersmith
    wc_len = wells_coppersmith(meta["mainshock"]["magnitude"])["length_km"]
    if patches and sum(p.length_km for p in patches) < 0.4 * wc_len:
        patches = []  # too few aftershock-lit traces (sparse early catalogues): fall back to one WC94 plane
    if not patches:
        method = "single_plane_wc94"
        r = meta.get("rupture_estimate") or {}
        strike = r.get("strike_deg", 0.0)
        # the nearest GEM trace roughly parallel to the aftershock axis supplies dip, rake and dip direction
        best, bd, bstrike = None, 1e9, strike
        for f in faults:
            if (f.get("slip_type") or "").startswith("Subduction"):
                continue
            for ln in f["lines"]:
                a = resample(np.asarray(ln, float), 2.0)
                if len(a) < 2:
                    continue
                d = np.hypot(a[:, 0] - cx, a[:, 1] - cy)
                k = int(np.argmin(d))
                j = min(k + 1, len(a) - 1); i0 = j - 1
                fs = float(np.degrees(np.arctan2(a[j, 0] - a[i0, 0], a[j, 1] - a[i0, 1])) % 360)
                diff = abs(((fs - strike) + 90) % 180 - 90)
                if diff <= 30 and d[k] < bd:
                    best, bd, bstrike = f, d[k], fs
        dip, rake, up, lo = _fault_params(best or {})
        # keep the GEM strike sense so its dip direction and rake stay meaningful
        if abs(((strike - bstrike) + 180) % 360 - 180) > 90:
            strike = (strike + 180) % 360
        L = r.get("length_km", 20.0)
        W = min(r.get("width_km", 12.0), (lo - up) / np.sin(np.radians(dip)))
        c = r.get("center_xy_km", [cx, cy])
        patches = [Patch(c[0], c[1], up, strike, dip, L, W, rake, fault_id=(best or {}).get("id"))]
    big = [e for e in meta["major_events"] if 0 <= e["dt_s"] <= 7 * 86400 and e["magnitude"] >= meta["mainshock"]["magnitude"] - 1.0]
    if not any(abs(e["dt_s"]) < 1 for e in big):
        big.append(meta["mainshock"])
    m0 = sum(moment_nm(e["magnitude"]) for e in big)
    slip = scale_slip(patches, m0)
    return patches, {"method": method, "n_patches": len(patches), "total_length_km": float(sum(p.length_km for p in patches)),
                     "slip_m": float(slip), "moment_nm": float(m0), "events_in_moment": [round(e["magnitude"], 1) for e in big],
                     "mc_used": mc, "near_km": NEAR_KM, "min_aftershocks": MIN_AFTERSHOCKS}


def main_mechanism(patches: list[Patch], x: float, y: float):
    """Receiver mechanism for the map and the statistic: the modelled patch nearest the mainshock epicentre."""
    # the GEM fault carrying most of the modelled rupture length, at its patch nearest the epicentre
    tot: dict = {}
    for p in patches:
        tot[p.fault_id] = tot.get(p.fault_id, 0.0) + p.length_km
    main_id = max(tot, key=tot.get)
    cand = [p for p in patches if p.fault_id == main_id]
    p = cand[int(np.argmin([np.hypot(q.x_km - x, q.y_km - y) for q in cand]))]
    return float(p.strike), float(p.dip), float(p.rake)


def stress_products(meta: dict, ev: pd.DataFrame, faults: list[dict], depth_km=10.0, spacing_km=3.0):
    patches, info = build_sources(meta, ev, faults)
    cx, cy = meta["center_xy_km"]
    half = meta["window"]["radius_km"] + 140
    # receiver faults
    rec = []
    for f in faults:
        if (f.get("slip_type") or "").startswith("Subduction"):
            continue
        dip, rake, up, lo = _fault_params(f)
        for ln in f["lines"]:
            pts = resample(np.asarray(ln, float), 3.0)
            if len(pts) < 2:
                continue
            inside = (np.abs(pts[:, 0] - cx) <= half) & (np.abs(pts[:, 1] - cy) <= half)
            if not inside.any():
                continue
            d = np.diff(pts, axis=0)
            strikes = np.degrees(np.arctan2(d[:, 0], d[:, 1])) % 360
            strikes = np.concatenate([strikes, strikes[-1:]])
            mid = up + (lo - up) / 2
            # receivers sit at mid-depth on the dipping plane, offset down-dip from the trace
            off = (mid - up) / np.tan(np.radians(max(dip, 10)))
            rx = pts[:, 0] + np.cos(np.radians(strikes)) * off
            ry = pts[:, 1] - np.sin(np.radians(strikes)) * off
            val = dcfs(patches, rx, ry, mid, strikes, dip, rake)
            # values on or next to the modelled rupture are meaningless (singular); blank within 3 km
            for p in patches:
                near = np.hypot(rx - p.x_km, ry - p.y_km) < max(3.0, p.length_km * 0.75)
                val[near] = np.nan
            rec.append({"xy": np.round(pts, 2).tolist(), "dcfs_bar": [None if not np.isfinite(v) else round(float(v), 3) for v in val],
                        "slip_type": f.get("slip_type")})
    # map slice
    strike, dip, rake = main_mechanism(patches, meta["mainshock"]["x_km"], meta["mainshock"]["y_km"])
    xs = np.arange(cx - half, cx + half + 1e-6, spacing_km)
    ys = np.arange(cy - half, cy + half + 1e-6, spacing_km)
    gx, gy = np.meshgrid(xs, ys)
    grid = dcfs(patches, gx.ravel(), gy.ravel(), depth_km, strike, dip, rake).reshape(gy.shape)
    # validation: aftershocks after day 1 up to a year, resolved on the main mechanism at their own depth
    dt = ev["dt_s"].to_numpy()
    mc = info["mc_used"]
    sel = (dt > 86400) & (ev["magnitude"].to_numpy() >= mc) & (~ev["depth_fixed"].to_numpy(bool))
    stats = None
    if sel.sum() >= 30:
        hx, hy = to_xy(ev["longitude"].to_numpy(float)[sel], ev["latitude"].to_numpy(float)[sel])
        hz = ev["depth_km"].to_numpy(float)[sel]
        if len(hx) > 15000:
            idx = np.random.default_rng(0).choice(len(hx), 15000, replace=False)
            hx, hy, hz = hx[idx], hy[idx], hz[idx]
        v = dcfs(patches, hx, hy, hz, strike, dip, rake)
        dmin = np.min([np.hypot(hx - p.x_km, hy - p.y_km) for p in patches], axis=0)
        far = dmin > 5
        inside = (np.abs(gx - cx) <= meta["window"]["radius_km"]) & (np.abs(gy - cy) <= meta["window"]["radius_km"])
        gmin = np.min([np.hypot(gx - p.x_km, gy - p.y_km) for p in patches], axis=0)
        cells = inside & (gmin > 5)
        stats = {"n_aftershocks": int(far.sum()), "fraction_positive": float((v[far] > 0).mean()) if far.any() else None,
                 "area_fraction_positive": float((grid[cells] > 0).mean()) if cells.any() else None,
                 "definition": "aftershocks from day 1 to day 365, M >= Mc, depth not fixed, > 5 km from the modelled rupture; ΔCFS on the mainshock mechanism at the hypocentre. Area fraction: map cells at 10 km depth inside the window."}
    return {
        "model": {**info, "shear_modulus_pa": 3e10, "lambda_pa": 3e10, "friction": 0.4,
                  "reference": "Okada (1992) BSSA 82(2); ΔCFS as in King, Stein & Lin (1994) BSSA 84(3); computed with pyrocko"},
        "patches": [{"x": round(p.x_km, 2), "y": round(p.y_km, 2), "top_km": p.top_km, "strike": round(p.strike, 1), "dip": p.dip,
                     "length_km": round(p.length_km, 2), "width_km": round(p.width_km, 2), "rake": p.rake} for p in patches],
        "receiver_mechanism": {"strike": strike, "dip": dip, "rake": rake},
        "map": {"x0": float(xs[0]), "y0": float(ys[0]), "dx": spacing_km, "nx": len(xs), "ny": len(ys), "depth_km": depth_km,
                "dcfs_bar": grid},
        "faults": rec, "validation": stats,
    }
