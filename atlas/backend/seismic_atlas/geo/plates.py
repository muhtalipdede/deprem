"""Plate boundaries (Bird 2003, PB2002) and rigid-plate GPS velocities for the plate-motion layer.

Velocities are relative to a fixed Eurasia, from Euler vectors fitted to GPS:
  Anatolia-Eurasia  31.7N, 31.8E, 1.45 deg/Myr  (Aktug et al., 2009, Stud. Geophys. Geod. 53:169-183)
  Anatolia-Arabia   32.1N, 38.5E, 1.10 deg/Myr  (same study)
  Arabia-Eurasia  = (Anatolia-Eurasia) - (Anatolia-Arabia), composed from the two vectors above.
The Aegean, Africa and other blocks are not given a velocity here: a single rigid-Anatolia rotation would
misrepresent the faster south-west Aegean motion, and Africa-Eurasia convergence is not part of that study.
Rigid-plate velocities ignore internal deformation near boundaries.
"""
from __future__ import annotations

import json

import numpy as np
from shapely.geometry import Point, box, shape
from shapely.prepared import prep

from ..config import STUDY_REGION
from .projection import to_xy

PB2002 = "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/"
EARTH_R_MM = 6371.0e6

POLES = {
    "AT_EU": (31.7, 31.8, 1.45),
    "AT_AR": (32.1, 38.5, 1.10),
}
REFERENCES = {
    "poles": "Aktuğ et al. (2009), Stud. Geophys. Geod. 53, 169–183, doi:10.1007/s11200-009-0011-0",
    "boundaries": "Bird (2003), G-cubed 4(3), 1027, doi:10.1029/2001GC000252 — PB2002 via github.com/fraxen/tectonicplates (ODC-By 1.0)",
}


def omega(lat, lon, deg_per_myr):
    la, lo = np.radians(lat), np.radians(lon)
    w = np.radians(deg_per_myr) / 1e6  # rad/yr
    return w * np.array([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)])


def plate_omegas() -> dict[str, np.ndarray]:
    at_eu = omega(*POLES["AT_EU"])
    at_ar = omega(*POLES["AT_AR"])
    return {"AT": at_eu, "AR": at_eu - at_ar, "EU": np.zeros(3)}


def velocity_en(w: np.ndarray, lon: np.ndarray, lat: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    la, lo = np.radians(lat), np.radians(lon)
    r = EARTH_R_MM * np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], -1)
    v = np.cross(np.broadcast_to(w, r.shape), r)
    e = np.stack([-np.sin(lo), np.cos(lo), np.zeros_like(lo)], -1)
    n = np.stack([-np.sin(la) * np.cos(lo), -np.sin(la) * np.sin(lo), np.cos(la)], -1)
    return (v * e).sum(-1), (v * n).sum(-1)  # mm/yr


def pole_lonlat(w: np.ndarray):
    rate = np.linalg.norm(w)
    if rate == 0:
        return None
    u = w / rate
    return {"lat": float(np.degrees(np.arcsin(u[2]))), "lon": float(np.degrees(np.arctan2(u[1], u[0]))),
            "deg_per_myr": float(np.degrees(rate) * 1e6)}


def build_plates(client, spacing_km: float = 45.0) -> dict:
    _, pb = client.get(PB2002 + "PB2002_plates.json")
    _, bb = client.get(PB2002 + "PB2002_boundaries.json")
    plates_fc, bound_fc = json.loads(pb), json.loads(bb)
    clip = box(*STUDY_REGION.as_tuple()).buffer(1.0)
    polys = {}
    for f in plates_fc["features"]:
        g = shape(f["geometry"])
        if g.intersects(clip):
            polys[f["properties"]["Code"]] = (f["properties"]["PlateName"], g.intersection(clip))
    names = {k: v[0] for k, v in polys.items()}
    oms = plate_omegas()

    # regular grid in the projected plane, back to lon/lat for plate lookup and velocities
    from .projection import to_lonlat
    x0, y0 = to_xy(np.array([STUDY_REGION.min_lon]), np.array([STUDY_REGION.min_lat]))
    x1, y1 = to_xy(np.array([STUDY_REGION.max_lon]), np.array([STUDY_REGION.max_lat]))
    xs = np.arange(float(x0[0]) - 200, float(x1[0]) + 200, spacing_km)
    ys = np.arange(float(y0[0]), float(y1[0]), spacing_km)
    gx, gy = np.meshgrid(xs, ys)
    lon, lat = to_lonlat(gx.ravel(), gy.ravel())
    inside_region = (lon >= STUDY_REGION.min_lon) & (lon <= STUDY_REGION.max_lon) & (lat >= STUDY_REGION.min_lat) & (lat <= STUDY_REGION.max_lat)
    prepared = {k: prep(v[1]) for k, v in polys.items()}
    pts = []
    for i in np.flatnonzero(inside_region):
        p = Point(lon[i], lat[i])
        code = next((k for k, pg in prepared.items() if pg.contains(p)), None)
        if code is None:
            continue
        pts.append((code, lon[i], lat[i], gx.ravel()[i], gy.ravel()[i]))
    out_pts = []
    for code, lo, la, x, y in pts:
        if code not in oms:
            out_pts.append({"plate": code, "x": round(float(x), 2), "y": round(float(y), 2), "ve": None, "vn": None})
            continue
        ve, vn = velocity_en(oms[code], np.array([lo]), np.array([la]))
        # local east/north -> projected x/y (TR-LCC is conformal, so a small step gives the rotation)
        ex, ey = to_xy(np.array([lo + 0.01]), np.array([la]))
        nx_, ny_ = to_xy(np.array([lo]), np.array([la + 0.01]))
        ex, ey = ex[0] - x, ey[0] - y
        nx_, ny_ = nx_[0] - x, ny_[0] - y
        eh, nh = np.hypot(ex, ey), np.hypot(nx_, ny_)
        vx = ve[0] * ex / eh + vn[0] * nx_ / nh
        vy = ve[0] * ey / eh + vn[0] * ny_ / nh
        out_pts.append({"plate": code, "x": round(float(x), 2), "y": round(float(y), 2),
                        "ve": round(float(ve[0]), 2), "vn": round(float(vn[0]), 2), "vx": round(float(vx), 2), "vy": round(float(vy), 2)})
    bounds = []
    for f in bound_fc["features"]:
        g = shape(f["geometry"])
        if not g.intersects(clip):
            continue
        g = g.intersection(clip)
        lines = g.geoms if g.geom_type == "MultiLineString" else [g] if g.geom_type == "LineString" else []
        for ln in lines:
            c = np.asarray(ln.coords)[:, :2]
            bx, by = to_xy(c[:, 0], c[:, 1])
            bounds.append({"name": f["properties"].get("Name"), "a": f["properties"].get("PlateA"), "b": f["properties"].get("PlateB"),
                           "xy": np.round(np.column_stack([bx, by]), 2).tolist()})
    labels = []
    for code, (name, g) in polys.items():
        if g.is_empty:
            continue
        rp = g.representative_point()
        lx, ly = to_xy(np.array([rp.x]), np.array([rp.y]))
        labels.append({"code": code, "name": name, "x": float(lx[0]), "y": float(ly[0])})
    return {"reference_frame": "Eurasia fixed", "poles": {k: pole_lonlat(v) for k, v in oms.items()},
            "modelled_plates": sorted(oms), "names": names, "grid_spacing_km": spacing_km,
            "points": out_pts, "boundaries": bounds, "labels": labels, "references": REFERENCES,
            "note": "Rigid-plate velocities from GPS Euler vectors; not measured at each arrow; internal deformation ignored."}
