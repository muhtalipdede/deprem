"""Static geographic assets: boundary outline, populated places, fault traces, terrain.

Sources (all openly licensed):
* Natural Earth 1:10m admin-0 countries and populated places — public domain.
* GEM Global Active Faults Database (Styron & Pagani 2020) — CC BY-SA 4.0.
* Terrain: AWS Open Data "Terrain Tiles" (Mapzen Terrarium encoding; SRTM,
  GMTED, ETOPO1 and others) — see https://registry.opendata.aws/terrain-tiles/.
"""
from __future__ import annotations

import io
import json
import math
from pathlib import Path

import numpy as np
from shapely.geometry import box, mapping, shape

from ..catalog.http import CachedClient
from ..config import STUDY_REGION
from .projection import to_xy

NE_COUNTRIES = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson"
NE_PLACES = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson"
GEM_FAULTS = "https://raw.githubusercontent.com/GEMScienceTools/gem-global-active-faults/master/geojson/gem_active_faults_harmonized.geojson"
TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

ATTRIBUTION = {
    "boundaries": "Natural Earth (public domain), 1:10m admin-0 countries",
    "places": "Natural Earth (public domain), populated places",
    "faults": "GEM Global Active Faults Database, Styron & Pagani (2020), Earthquake Spectra 36(1_suppl):160-180, "
              "doi:10.1177/8755293020944182 — CC BY-SA 4.0. Regional source catalogue: EMME (Danciu et al.)",
    "terrain": "AWS Terrain Tiles (Mapzen Terrarium): SRTM, GMTED2010, ETOPO1 and others — "
               "https://github.com/tilezen/joerd/blob/master/docs/attribution.md",
}


def _lines_xy(geom) -> list[list[list[float]]]:
    out = []
    if geom.geom_type in ("Polygon",):
        geoms = [geom.exterior]
    elif geom.geom_type == "MultiPolygon":
        geoms = [g.exterior for g in geom.geoms]
    elif geom.geom_type == "LineString":
        geoms = [geom]
    elif geom.geom_type == "MultiLineString":
        geoms = list(geom.geoms)
    else:
        geoms = []
    for g in geoms:
        lon, lat = np.asarray(g.coords).T[:2]
        x, y = to_xy(lon, lat)
        out.append(np.round(np.column_stack([x, y]), 2).tolist())
    return out


def build_boundaries(client: CachedClient | None = None) -> dict:
    client = client or CachedClient()
    _, body = client.get(NE_COUNTRIES)
    fc = json.loads(body)
    clip = box(*STUDY_REGION.as_tuple()).buffer(1.0)
    countries = []
    for f in fc["features"]:
        g = shape(f["geometry"])
        if not g.intersects(clip):
            continue
        iso = f["properties"].get("ISO_A3") or f["properties"].get("ADM0_A3")
        is_tr = iso == "TUR"
        g = g.intersection(clip).simplify(0.005 if is_tr else 0.02, preserve_topology=True)
        countries.append({"iso": iso, "name": f["properties"].get("NAME"), "turkiye": is_tr, "lines": _lines_xy(g),
                          "polygon_lonlat": mapping(g) if is_tr else None})
    return {"attribution": ATTRIBUTION["boundaries"], "countries": countries}


def build_places(client: CachedClient | None = None, min_pop: int = 150_000) -> dict:
    client = client or CachedClient()
    _, body = client.get(NE_PLACES)
    fc = json.loads(body)
    out = []
    for f in fc["features"]:
        pr = f["properties"]
        lon, lat = f["geometry"]["coordinates"]
        if not STUDY_REGION.contains(lon, lat):
            continue
        pop = pr.get("pop_max") or 0
        if pop < min_pop and pr.get("adm0cap") != 1 and pr.get("adm0_a3") != "TUR":
            continue
        if pr.get("adm0_a3") == "TUR" and pop < 60_000:
            continue
        x, y = to_xy(lon, lat)
        out.append({"name": pr.get("name"), "lon": lon, "lat": lat, "x": round(float(x), 2), "y": round(float(y), 2),
                    "pop": int(pop), "country": pr.get("adm0_a3"), "capital": pr.get("adm0cap") == 1})
    out.sort(key=lambda p: -p["pop"])
    return {"attribution": ATTRIBUTION["places"], "places": out}


def _parse_tuple(v):
    if v is None:
        return None
    try:
        vals = [float(t) if t.strip() else None for t in str(v).strip("()").split(",")]
        return vals[0] if vals else None
    except ValueError:
        return None


def build_faults(client: CachedClient | None = None) -> dict:
    """GEM fault traces in the study region. Only surface traces are given; no
    downward extrapolation is performed here. Dip/rake/seismogenic depth
    attributes are passed through as reported by the source."""
    client = client or CachedClient()
    _, body = client.get(GEM_FAULTS)
    fc = json.loads(body)
    clip = box(*STUDY_REGION.as_tuple())
    faults = []
    for f in fc["features"]:
        if not f.get("geometry"):
            continue
        g = shape(f["geometry"])
        if not g.intersects(clip):
            continue
        g = g.intersection(clip)
        pr = f["properties"]
        faults.append({
            "id": pr.get("catalog_id"), "name": pr.get("name") or pr.get("fz_name"),
            "slip_type": pr.get("slip_type"), "dip": _parse_tuple(pr.get("average_dip")),
            "rake": _parse_tuple(pr.get("average_rake")), "net_slip_rate_mm_yr": _parse_tuple(pr.get("net_slip_rate")),
            "upper_seis_depth_km": _parse_tuple(pr.get("upper_seis_depth")),
            "lower_seis_depth_km": _parse_tuple(pr.get("lower_seis_depth")),
            "catalog": pr.get("catalog_name"), "lines": _lines_xy(g),
            "lines_lonlat": [np.round(np.asarray(ln.coords)[:, :2], 4).tolist() for ln in
                             (g.geoms if g.geom_type == "MultiLineString" else [g])] if g.geom_type in
                            ("LineString", "MultiLineString") else [],
        })
    return {"attribution": ATTRIBUTION["faults"], "faults": faults}


def _tile_xy(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def build_terrain(z: int = 7, out_res_km: float = 4.0, client: CachedClient | None = None) -> dict:
    """Resample Terrarium tiles onto a regular projected grid (metres above MSL)."""
    from PIL import Image
    from scipy.ndimage import map_coordinates

    client = client or CachedClient()
    r = STUDY_REGION
    tx0, ty0 = _tile_xy(r.min_lon, r.max_lat, z)
    tx1, ty1 = _tile_xy(r.max_lon, r.min_lat, z)
    xs, ys = range(int(tx0), int(tx1) + 1), range(int(ty0), int(ty1) + 1)
    mosaic = np.zeros((len(ys) * 256, len(xs) * 256), np.float32)
    for j, ty in enumerate(ys):
        for i, tx in enumerate(xs):
            _, png = client.get(TERRARIUM.format(z=z, x=tx, y=ty))
            a = np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), np.float32)
            mosaic[j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    # projected output grid
    cx, cy = to_xy(np.array([r.min_lon, r.max_lon, r.min_lon, r.max_lon]), np.array([r.min_lat, r.min_lat, r.max_lat, r.max_lat]))
    x0, x1, y0, y1 = cx.min(), cx.max(), cy.min(), cy.max()
    nx, ny = int((x1 - x0) / out_res_km) + 1, int((y1 - y0) / out_res_km) + 1
    gx, gy = np.meshgrid(x0 + out_res_km * np.arange(nx), y0 + out_res_km * np.arange(ny))
    from .projection import to_lonlat
    lon, lat = to_lonlat(gx.ravel(), gy.ravel())
    px, py = _tile_xy_vec(lon, lat, z)
    col = (px - xs[0]) * 256 - 0.5
    row = (py - ys[0]) * 256 - 0.5
    h = map_coordinates(mosaic, [row, col], order=1, mode="nearest").reshape(ny, nx)
    return {"attribution": ATTRIBUTION["terrain"], "x0": float(x0), "y0": float(y0), "dx": out_res_km,
            "nx": nx, "ny": ny, "units": "metres above mean sea level", "zoom": z,
            "heights": h.astype(np.float32)}


def _tile_xy_vec(lon, lat, z):
    n = 2 ** z
    x = (np.asarray(lon) + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n
    return x, y


def write_json(obj, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":")))


GEONAMES_CITIES = "https://raw.githubusercontent.com/lutangar/cities.json/master/cities.json"


def build_gazetteer(client: CachedClient | None = None, box=(34.5, 43.5, 24.0, 46.5)) -> dict:
    """Towns with population >= 1000 (GeoNames cities1000, CC BY 4.0, via lutangar/cities.json) in the box.
    Used to name forecast regions; finer than the Natural Earth places used for map labels."""
    client = client or CachedClient()
    _, body = client.get(GEONAMES_CITIES)
    out = []
    for c in json.loads(body):
        lon, lat = float(c["lng"]), float(c["lat"])
        if box[0] <= lat <= box[1] and box[2] <= lon <= box[3]:
            out.append({"name": c["name"], "lon": round(lon, 4), "lat": round(lat, 4), "cc": c["country"]})
    return {"attribution": "GeoNames (geonames.org), CC BY 4.0, cities1000 via github.com/lutangar/cities.json", "places": out}
