"""FastAPI service for the Türkiye 3D Seismic Atlas."""
from __future__ import annotations

import json
import struct
from functools import lru_cache

import numpy as np
import pandas as pd
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response

from .. import __version__
from ..catalog.completeness import completeness_report
from ..catalog.filters import CatalogFilter, apply_filter, to_event_set
from ..catalog.store import load_catalog, load_state
from ..config import ALLOWED_EXAGGERATIONS, DEFAULT_EXAGGERATION, data_dir
from ..export import formats
from ..geo.projection import projection_metadata
from ..geo.regions import REGIONS
from ..recon.grid import Grid, make_grid
from ..recon.kde import KDEParams
from ..recon.mesh import Mesh, unpack_meshes
from ..recon.pipeline import ReconRequest, catalog_token, result_dir
from ..recon.tubes import tube_mesh
from ..validation.analysis import sensitivity
from .jobs import JobManager
from .points import pack_points

DISCLAIMER = {
    "tr": "Hiposantrlar belirsizlik içeren gözlemlerdir. Yoğunluk hacimleri istatistiksel yeniden yapılandırmalardır; "
          "tüpler kümelenmiş sismisitenin geometrik temsilleridir; tahmini düzlemler deneyseldir. Hiçbiri doğrulanmış "
          "yeraltı fay geometrisi değildir. Bu uygulama deprem tahmini yapmaz.",
    "en": "Hypocentres are observations with uncertainty. Density volumes are statistical reconstructions; tubes are "
          "geometric representations of clustered seismicity; estimated planes are experimental. None of these is "
          "confirmed subsurface fault geometry. This application does not predict earthquakes.",
}

app = FastAPI(title="Türkiye 3D Seismic Atlas API", version=__version__)
app.add_middleware(GZipMiddleware, minimum_size=2048)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
jobs = JobManager()


@lru_cache(maxsize=2)
def _catalog(token: str) -> pd.DataFrame:
    return load_catalog()


def catalog() -> pd.DataFrame:
    return _catalog(catalog_token())


def _filter_from_query(start, end, min_mag, max_mag, min_depth, max_depth, sources, bbox, exclude_fixed,
                       declustered=False) -> CatalogFilter:
    return CatalogFilter(start=start, end=end, min_magnitude=min_mag, max_magnitude=max_mag,
                         min_depth_km=min_depth, max_depth_km=max_depth,
                         sources=[s for s in sources.split(",") if s] if sources else None,
                         bbox=tuple(float(v) for v in bbox.split(",")) if bbox else None,
                         exclude_fixed_depth=exclude_fixed, declustered=declustered)


def _bin(b: bytes) -> Response:
    return Response(b, media_type="application/octet-stream", headers={"Cache-Control": "public, max-age=3600"})


@app.get("/api/health")
def health():
    return {"ok": True, "version": __version__, "catalog_events": int(len(catalog()))}


@app.get("/api/meta")
def meta():
    return {"version": __version__, "projection": projection_metadata(), "regions": REGIONS,
            "exaggerations": ALLOWED_EXAGGERATIONS, "default_exaggeration": DEFAULT_EXAGGERATION,
            "disclaimer": DISCLAIMER}


@app.get("/api/catalog/summary")
def catalog_summary():
    df = catalog()
    state = load_state()
    rep = completeness_report(df)
    last = state.get("reports", [])[-1] if state.get("reports") else {}
    return {"n_events": int(len(df)), "sources": rep["by_source"], "completeness": rep["overall"],
            "by_year": rep["by_year"], "depth_quality": last.get("depth_quality"), "sync": state.get("sources", {}),
            "time_range": [df["time"].min().isoformat(), df["time"].max().isoformat()] if len(df) else None}


@app.get("/api/catalog/points")
def catalog_points(start: str | None = None, end: str | None = None, min_mag: float | None = None,
                   max_mag: float | None = None, min_depth: float | None = None, max_depth: float | None = None,
                   sources: str | None = None, bbox: str | None = None, exclude_fixed: bool = False,
                   offset: int = 0, limit: int = Query(200_000, le=500_000)):
    f = _filter_from_query(start, end, min_mag, max_mag, min_depth, max_depth, sources, bbox, exclude_fixed)
    df = apply_filter(catalog(), f).sort_values("magnitude", ascending=False, kind="stable")
    total = len(df)
    return _bin(pack_points(df.iloc[offset:offset + limit], {"total": total, "offset": offset}))


@app.get("/api/catalog/export")
def catalog_export(format: str = "csv", start: str | None = None, end: str | None = None,
                   min_mag: float | None = None, max_mag: float | None = None, min_depth: float | None = None,
                   max_depth: float | None = None, sources: str | None = None, bbox: str | None = None,
                   exclude_fixed: bool = False, declustered: bool = False):
    f = _filter_from_query(start, end, min_mag, max_mag, min_depth, max_depth, sources, bbox, exclude_fixed, declustered)
    df = apply_filter(catalog(), f)
    meta = {"filter": f.to_dict(), "sources": df["source"].value_counts().to_dict(), "n_events": len(df),
            "units": {"depth_km": "km below sea level", "magnitude": "as reported (see mag_type)"},
            "attribution": "AFAD (deprem.afad.gov.tr); USGS ComCat; EMSC; see README"}
    if format == "geojson":
        return Response(formats.catalog_geojson(df, meta), media_type="application/geo+json",
                        headers={"Content-Disposition": "attachment; filename=earthquakes.geojson"})
    return Response(formats.catalog_csv(df, meta), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=earthquakes.csv"})


@app.get("/api/geo/{name}")
def geo_asset(name: str):
    if name not in ("boundaries", "faults", "places"):
        raise HTTPException(404)
    p = data_dir() / "assets" / f"{name}.json"
    if not p.exists():
        raise HTTPException(404, "run `seismic-atlas build-assets` first")
    return Response(p.read_bytes(), media_type="application/json")


@app.get("/api/geo/terrain.bin")
def terrain():
    p = data_dir() / "assets" / "terrain.bin"
    if not p.exists():
        raise HTTPException(404, "run `seismic-atlas build-assets` first")
    return _bin(p.read_bytes())


# ---------------------------------------------------------------- reconstruction jobs
@app.post("/api/reconstruct")
def reconstruct(body: dict = Body(...)):
    req = ReconRequest.from_dict(body)
    return jobs.submit(req)


@app.get("/api/jobs/{key}")
def job_status(key: str):
    return {"job_id": key, **jobs.status(key)}


@app.delete("/api/jobs/{key}")
def job_cancel(key: str):
    return jobs.cancel(key)


def _rdir(key: str):
    d = result_dir(key)
    if not (d / "meta.json").exists():
        raise HTTPException(404, "result not ready")
    return d


@app.get("/api/results/{key}/meta")
def result_meta(key: str):
    d = _rdir(key)
    meta = json.loads((d / "meta.json").read_text())
    meta["structures"] = json.loads((d / "structures.json").read_text())
    planes = json.loads((d / "planes.json").read_text())
    meta["planes_list"] = planes
    tubes = json.loads((d / "tubes.json").read_text())
    meta["tubes_list"] = [{k: v for k, v in t.items() if k not in ("points", "radii")} for t in tubes]
    return JSONResponse(meta)


@app.get("/api/results/{key}/meshes")
def result_meshes(key: str):
    return _bin((_rdir(key) / "meshes.bin").read_bytes())


@app.get("/api/results/{key}/tubes")
def result_tubes(key: str):
    return Response((_rdir(key) / "tubes.json").read_bytes(), media_type="application/json")


@app.get("/api/results/{key}/planes")
def result_planes(key: str):
    return Response((_rdir(key) / "planes.json").read_bytes(), media_type="application/json")


@app.get("/api/results/{key}/density")
def result_density(key: str):
    d = _rdir(key)
    if not (d / "density.u8").exists():
        raise HTTPException(404, "no density field for this result")
    hdr = (d / "density.json").read_bytes()
    hdr += b" " * ((4 - len(hdr) % 4) % 4)
    return _bin(b"SAD1" + struct.pack("<I", len(hdr)) + hdr + (d / "density.u8").read_bytes())


def _load_all_meshes(d, tube_radius_scale: float = 1.0) -> tuple[list[Mesh], dict]:
    meshes, _ = unpack_meshes((d / "meshes.bin").read_bytes())
    for m in meshes:
        m.meta.setdefault("kind", "density_isosurface")
    for t in json.loads((d / "tubes.json").read_text()):
        tm = tube_mesh(np.array(t["points"]), np.array(t["radii"]), radius_scale=tube_radius_scale)
        tm.meta = {"id": t["id"], "kind": "seismicity_tube", "n_events": t["n_events"]}
        meshes.append(tm)
    for p in json.loads((d / "planes.json").read_text()):
        poly = np.array(p["polygon"], np.float32)
        c = poly.mean(axis=0)
        v = np.vstack([c, poly]).astype(np.float32)
        f = np.array([(0, i + 1, (i + 1) % len(poly) + 1) for i in range(len(poly))], np.uint32)
        meshes.append(Mesh(v, f, None, {}, {"id": p["id"], "kind": "estimated_plane_experimental",
                                            "strike_deg": p["strike_deg"], "dip_deg": p["dip_deg"]}))
    meta = json.loads((d / "meta.json").read_text())
    return meshes, meta


@app.get("/api/results/{key}/export")
def result_export(key: str, format: str = "glb", tube_radius_scale: float = 1.0):
    d = _rdir(key)
    meta = json.loads((d / "meta.json").read_text())
    fname = f"seismic-atlas-{key}"
    if format == "json":
        return Response(json.dumps(meta, indent=1).encode(), media_type="application/json",
                        headers={"Content-Disposition": f"attachment; filename={fname}-parameters.json"})
    if format in ("vti", "npz"):
        if not (d / "density.npy").exists():
            raise HTTPException(404, "no density field")
        g = Grid(**{k: meta["grid"][k] for k in ("x0", "y0", "z0", "dx", "dy", "dz", "nx", "ny", "nz")})
        fields = {"density_per_km3": np.load(d / "density.npy")}
        if (d / "stability.npy").exists():
            fields["bootstrap_stability"] = np.load(d / "stability.npy")
        blob = formats.field_vti(g, fields, meta) if format == "vti" else formats.field_npz(g, fields, meta)
        return Response(blob, media_type="application/octet-stream",
                        headers={"Content-Disposition": f"attachment; filename={fname}-density.{format}"})
    meshes, meta = _load_all_meshes(d, tube_radius_scale)
    if format == "obj":
        blob = formats.meshes_obj(meshes, meta)
    elif format == "vtk":
        blob = formats.meshes_vtk(meshes, meta)
    elif format == "glb":
        blob = formats.meshes_glb(meshes, {k: meta[k] for k in ("request", "coordinate_system", "units", "data", "integrity")},
                                  {"density_isosurface": (1.0, 0.6, 0.2, 0.8), "seismicity_tube": (1.0, 0.75, 0.3, 0.9),
                                   "estimated_plane_experimental": (0.85, 0.85, 1.0, 0.35)})
    else:
        raise HTTPException(400, "format must be glb, obj, vtk, vti, npz or json")
    return Response(blob, media_type="application/octet-stream",
                    headers={"Content-Disposition": f"attachment; filename={fname}.{format}"})


@app.post("/api/validation/sensitivity")
async def validation_sensitivity(body: dict = Body(...)):
    req = ReconRequest.from_dict(body)

    def work():
        bbox = req.effective_bbox()
        sel = apply_filter(catalog(), CatalogFilter(**{**req.filter.to_dict(), "bbox": bbox}))
        if sel.empty:
            return {"rows": []}
        ev = to_event_set(sel)
        x, y, _ = ev.xyz.T
        g = make_grid(x.min() - 40, x.max() + 40, y.min() - 40, y.max() + 40, -60, 0,
                      max(req.resolution_km, 3.0), None, 2_000_000)
        return sensitivity(g, ev, KDEParams(**req.kde.to_dict()))

    return await run_in_threadpool(work)
