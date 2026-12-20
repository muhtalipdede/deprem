"""Seismic-gap indicator: time since the last large rupture and accumulated slip deficit on GEM faults.

For every GEM fault (resampled every STEP_KM km):
  * last rupture: the most recent instrumental event (USGS ComCat, Mw >= MIN_MW, depth <= MAX_DEPTH_KM,
    since 1900) whose simplified rupture covers the point. The rupture is
      - the Coulomb source model of the matching story sequence when there is one (aftershock-lit
        GEM traces, or a WC94 plane), or otherwise
      - a straight line centred on the nearest point of the fastest GEM fault (>= half the top rate)
        within HOST_KM of the epicentre, along the local strike of the nearest GEM fault,
        with the Wells & Coppersmith (1994) surface rupture length (all slip types). Points within
        COVER_KM of that line are counted as ruptured;
  * elapsed = reference date - last rupture year; when nothing qualifies since 1900 the value is a
    lower bound (pre-1900 historical ruptures are not included);
  * slip deficit = GEM net slip rate x elapsed (assumes full release in the last event, steady loading).
  * gps_mm_yr: for points within BOUNDARY_KM of a PB2002 Anatolia-Eurasia or Anatolia-Arabia boundary,
    the rigid-plate relative velocity (Aktug et al. 2009 Euler vectors) projected on the local strike,
    as an independent check on the GEM rate.
This is an indicator of accumulated strain under simple assumptions, not a probability or a forecast.
"""
from __future__ import annotations

import io
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from ..geo.plates import plate_omegas, velocity_en
from ..geo.projection import to_lonlat, to_xy

STEP_KM = 5.0
MIN_MW = 6.5
MAX_DEPTH_KM = 40.0
COVER_KM = 12.0
HOST_KM = 40.0
BOUNDARY_KM = 30.0
MIN_RATE = 0.5
USGS_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
BBOX = dict(minlatitude=34.0, maxlatitude=43.5, minlongitude=24.0, maxlongitude=46.0)


def srl_km(mw: float) -> float:
    """Wells & Coppersmith (1994) surface rupture length, all slip types: log10 L = -3.22 + 0.69 M."""
    return float(10 ** (-3.22 + 0.69 * mw))


def fetch_usgs(client, start="1900-01-01", end=None, min_mag=6.0) -> pd.DataFrame:
    end = end or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    params = {"format": "csv", "starttime": start, "endtime": end, "minmagnitude": min_mag, "orderby": "time-asc", **BBOX}
    status, body = client.get(USGS_URL, params=params)
    if status != 200:
        raise RuntimeError(f"USGS ComCat returned {status}")
    df = pd.read_csv(io.BytesIO(body))
    df["time"] = pd.to_datetime(df["time"], utc=True)
    return df


def _resample(line: np.ndarray, step=STEP_KM) -> np.ndarray:
    seg = np.hypot(*np.diff(line, axis=0).T)
    s = np.concatenate([[0], np.cumsum(seg)])
    if s[-1] < 1e-6:
        return line[:1]
    q = np.linspace(0, s[-1], max(2, int(np.ceil(s[-1] / step)) + 1))
    return np.column_stack([np.interp(q, s, line[:, 0]), np.interp(q, s, line[:, 1])])


def _strike_vec(xy: np.ndarray) -> np.ndarray:
    d = np.gradient(xy, axis=0) if len(xy) > 1 else np.array([[1.0, 0.0]])
    n = np.linalg.norm(d, axis=1, keepdims=True)
    return d / np.where(n > 0, n, 1)


def _seg_dist(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1)


def fault_points(faults: list[dict]):
    """Resampled trace points of faults with a usable slip rate."""
    out = []
    for f in faults:
        rate = f.get("net_slip_rate_mm_yr")
        if rate is None or not np.isfinite(rate) or rate < MIN_RATE:
            continue
        if (f.get("slip_type") or "").startswith("Subduction"):
            continue  # Hellenic/Cyprus megathrusts: plate-boundary rate, not a crustal fault slip rate
        for ln in f["lines"]:
            xy = _resample(np.asarray(ln, float))
            if len(xy) < 2:
                continue
            out.append({"id": f["id"], "name": f.get("name"), "slip_type": f.get("slip_type"),
                        "rate": float(rate), "xy": xy, "dir": _strike_vec(xy)})
    return out


def rupture_lines(events: pd.DataFrame, segs: list[dict], stories: list[dict]):
    """One list of straight rupture segments (x0, y0, x1, y1) per event, and how each was made."""
    allp = np.concatenate([s["xy"] for s in segs])
    allr = np.concatenate([np.full(len(s["xy"]), s["rate"]) for s in segs])
    alld = np.concatenate([s["dir"] for s in segs])
    res = []
    for e in events.itertuples():
        ex, ey = float(e.x), float(e.y)
        story = next((s for s in stories if abs((s["time"] - e.time).total_seconds()) < 2 * 86400
                      and np.hypot(s["x"] - ex, s["y"] - ey) < 150 and s["patches"]), None)
        if story is not None:
            lines = []
            for p in story["patches"]:
                a = np.radians(p["strike"])
                sx, sy = np.sin(a) * p["length_km"] / 2, np.cos(a) * p["length_km"] / 2
                lines.append((p["x"] - sx, p["y"] - sy, p["x"] + sx, p["y"] + sy))
            res.append({"lines": lines, "method": f"story_model:{story['id']}", "length_km": float(sum(p["length_km"] for p in story["patches"]))})
            continue
        d = np.hypot(allp[:, 0] - ex, allp[:, 1] - ey)
        L = srl_km(float(e.mag))
        near = np.where(d <= HOST_KM)[0]
        if not len(near):
            res.append({"lines": [], "method": f"no_gem_fault_within_{HOST_KM:.0f}km", "length_km": L})
            continue
        # host: the fastest-slipping fault near the epicentre (large events concentrate on fast faults),
        # then its nearest point
        fast = near[allr[near] >= 0.5 * allr[near].max()]
        i = int(fast[np.argmin(d[fast])])
        # early epicentres can be tens of km off; centre the rupture on the nearest fault point
        u, (cx, cy) = alld[i], allp[i]
        res.append({"lines": [(cx - u[0] * L / 2, cy - u[1] * L / 2, cx + u[0] * L / 2, cy + u[1] * L / 2)],
                    "method": "wc94_centred_on_nearest_fault", "length_km": L})
    return res


def _boundary_rate(segs, plates: dict | None):
    """Rigid-plate relative velocity along strike near AT-EU / AT-AR boundaries (mm/yr), else NaN."""
    rates = [np.full(len(s["xy"]), np.nan) for s in segs]
    if not plates:
        return rates
    om = plate_omegas()
    pairs = []
    for b in plates.get("boundaries", []):
        key = {b["a"], b["b"]}
        if key in ({"AT", "EU"}, {"AT", "AR"}):
            other = (key - {"AT"}).pop()
            pairs.append((np.asarray(b["xy"], float), om["AT"] - om[other]))
    if not pairs:
        return rates
    for k, s in enumerate(segs):
        p = s["xy"]
        best = np.full(len(p), np.inf)
        w = [None] * len(p)
        for bxy, wrel in pairs:
            for j in range(len(bxy) - 1):
                dd = _seg_dist(p, bxy[j], bxy[j + 1])
                m = dd < best
                best[m] = dd[m]
                for i in np.where(m)[0]:
                    w[i] = wrel
        lon, lat = to_lonlat(p[:, 0], p[:, 1])
        for i in np.where(best <= BOUNDARY_KM)[0]:
            ve, vn = velocity_en(w[i], np.array([lon[i]]), np.array([lat[i]]))
            rates[k][i] = abs(float(ve[0]) * s["dir"][i, 0] + float(vn[0]) * s["dir"][i, 1])
    return rates


def seismic_gaps(faults: list[dict], usgs: pd.DataFrame, stories: list[dict] | None = None,
                 plates: dict | None = None, ref_date: datetime | None = None) -> dict:
    ref = ref_date or datetime.now(timezone.utc)
    ref_year = ref.year + (ref.timetuple().tm_yday - 1) / 365.25
    ev = usgs[(usgs["mag"] >= MIN_MW) & (usgs["depth"].fillna(10) <= MAX_DEPTH_KM)].copy()
    ev["x"], ev["y"] = to_xy(ev["longitude"].to_numpy(float), ev["latitude"].to_numpy(float))
    ev = ev.sort_values("time").reset_index(drop=True)
    segs = fault_points(faults)
    rups = rupture_lines(ev, segs, stories or [])
    t0 = pd.Timestamp(ev["time"].min()) if len(ev) else pd.Timestamp("1900-01-01", tz="UTC")
    start_year = 1900.0
    gps = _boundary_rate(segs, plates)

    out_faults = []
    for k, s in enumerate(segs):
        p = s["xy"]
        last = np.full(len(p), -1)
        for j, r in enumerate(rups):  # events sorted by time: later ones overwrite
            for (x0, y0, x1, y1) in r["lines"]:
                m = _seg_dist(p, np.array([x0, y0]), np.array([x1, y1])) <= COVER_KM
                last[m] = j
        yrs = np.array([ev.loc[j, "time"].year + (ev.loc[j, "time"].dayofyear - 1) / 365.25 if j >= 0 else start_year for j in last])
        elapsed = ref_year - yrs
        deficit = s["rate"] * elapsed / 1000.0
        out_faults.append({
            "id": s["id"], "name": s["name"], "slip_type": s["slip_type"], "rate_mm_yr": s["rate"],
            "xy": np.round(p, 2).tolist(), "last_event": last.tolist(),
            "elapsed_yr": np.round(elapsed, 1).tolist(), "deficit_m": np.round(deficit, 3).tolist(),
            "gps_mm_yr": [None if not np.isfinite(v) else round(float(v), 1) for v in gps[k]],
        })

    events = []
    for j, e in ev.iterrows():
        r = rups[j]
        events.append({"time": e["time"].isoformat(), "year": int(e["time"].year), "mw": float(e["mag"]),
                       "mag_type": str(e.get("magType")), "lon": float(e["longitude"]), "lat": float(e["latitude"]),
                       "depth_km": float(e["depth"]) if pd.notna(e["depth"]) else None, "x": round(float(e["x"]), 2),
                       "y": round(float(e["y"]), 2), "place": str(e.get("place")), "usgs_id": str(e.get("id")),
                       "rupture_method": r["method"], "rupture_length_km": round(r["length_km"], 1),
                       "rupture_lines": [[round(v, 2) for v in ln] for ln in r["lines"]]})

    # GEM rate vs plate-model rate where both exist (check, not used in the deficit)
    a = np.array([(f["rate_mm_yr"], g) for f in out_faults for g in f["gps_mm_yr"] if g is not None and f["rate_mm_yr"] >= 8])
    check = None
    if len(a):
        check = {"scope": "GEM faults with rate >= 8 mm/yr within 30 km of the AT-EU / AT-AR boundary", "n_points": int(len(a)), "gem_median_mm_yr": round(float(np.median(a[:, 0])), 1),
                 "plate_model_median_mm_yr": round(float(np.median(a[:, 1])), 1)}
    return {
        "reference_date": ref.strftime("%Y-%m-%d"), "start_year": int(start_year), "catalog_start": str(t0.date()),
        "params": {"min_mw": MIN_MW, "max_depth_km": MAX_DEPTH_KM, "cover_km": COVER_KM, "step_km": STEP_KM,
                   "min_rate_mm_yr": MIN_RATE, "host_km": HOST_KM},
        "events": events, "faults": out_faults, "rate_check": check,
        "references": {
            "events": "USGS ComCat (earthquake.usgs.gov), includes ISC-GEM-derived Mw for early events",
            "faults": "GEM Global Active Faults (Styron & Pagani 2020); slip rates as reported there",
            "rupture_length": "Wells & Coppersmith (1994) BSSA 84(4), surface rupture length, all slip types",
            "plates": "Aktuğ et al. (2009) Euler vectors; Bird (2003) PB2002 boundaries",
        },
        "note": ("Indicator of accumulated slip under simple assumptions (steady loading at the GEM rate, full release "
                 "in the last catalogued Mw>=6.5 event). Points with no such event since 1900 are lower bounds: "
                 "historical (pre-1900) ruptures are not included. Not a probability and not a forecast."),
    }
