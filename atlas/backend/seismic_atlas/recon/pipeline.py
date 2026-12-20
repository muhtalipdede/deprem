"""End-to-end reconstruction pipeline with content-addressed caching."""
from __future__ import annotations

import hashlib
import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

from .. import __version__
from ..catalog.filters import CatalogFilter, apply_filter, to_event_set
from ..config import STUDY_REGION, cache_dir, catalog_path
from ..geo.projection import projection_metadata, to_xy
from ..geo.regions import REGIONS
from .clustering import hdbscan_clusters
from .faultplanes import PlaneParams, estimate_planes
from .grid import Grid, make_grid
from .isosurface import IsoParams, event_labels, extract_structures, resolve_threshold
from .kde import KDEParams, kde3d, prepare_events, sample
from .mesh import Mesh, pack_meshes
from .tubes import TubeParams, reconstruct_tubes

ALGORITHMS = ("isosurface", "tubes", "planes")


@dataclass
class ReconRequest:
    filter: CatalogFilter = field(default_factory=CatalogFilter)
    region: str | None = None                       # preset key, or None for bbox / national
    bbox: tuple[float, float, float, float] | None = None
    algorithms: list[str] = field(default_factory=lambda: ["isosurface"])
    resolution_km: float = 4.0                      # requested horizontal voxel size
    vertical_resolution_km: float | None = None     # default: resolution / 2
    max_voxels: int = 6_000_000
    max_grid_depth_km: float | None = None          # default: 99.5th percentile depth + 3σ_v
    bootstrap: int = 0
    kde: KDEParams = field(default_factory=KDEParams)
    iso: IsoParams = field(default_factory=IsoParams)
    tubes: TubeParams = field(default_factory=TubeParams)
    planes: PlaneParams = field(default_factory=PlaneParams)

    @classmethod
    def from_dict(cls, d: dict) -> "ReconRequest":
        d = dict(d or {})
        sub = {"filter": CatalogFilter, "kde": KDEParams, "iso": IsoParams, "tubes": TubeParams, "planes": PlaneParams}
        kw = {}
        for k, v in d.items():
            if k in sub and isinstance(v, dict):
                kw[k] = sub[k](**v)
            elif k in cls.__dataclass_fields__:
                kw[k] = tuple(v) if k == "bbox" and v is not None else v
        r = cls(**kw)
        if r.filter.bbox is not None:
            r.filter.bbox = tuple(r.filter.bbox)
        r.algorithms = [a for a in r.algorithms if a in ALGORITHMS] or ["isosurface"]
        return r

    def to_dict(self) -> dict:
        return json.loads(json.dumps(asdict(self), default=str))

    def effective_bbox(self) -> tuple[float, float, float, float]:
        if self.region and self.region in REGIONS:
            return tuple(REGIONS[self.region]["bbox"])
        if self.bbox:
            return tuple(self.bbox)
        return STUDY_REGION.as_tuple()

    def cache_key(self, catalog_token: str) -> str:
        raw = json.dumps([self.to_dict(), catalog_token, __version__], sort_keys=True)
        return hashlib.sha256(raw.encode()).hexdigest()[:24]


def catalog_token(path: Path | None = None) -> str:
    p = path or catalog_path()
    if not p.exists():
        return "none"
    st = p.stat()
    return f"{st.st_size}-{int(st.st_mtime)}"


@dataclass
class ReconResult:
    key: str
    meta: dict
    meshes: list[Mesh]
    structures: list[dict]
    tubes: list[dict]
    planes: list[dict]
    grid: Grid | None
    density: np.ndarray | None
    stability: np.ndarray | None = None


def _progress(cb, stage, frac):
    if cb:
        cb(stage, frac)


def run_reconstruction(df: pd.DataFrame, req: ReconRequest, cancel=None, progress=None,
                       key: str = "adhoc") -> ReconResult:
    t_start = time.time()
    bbox = req.effective_bbox()
    f = CatalogFilter(**{**asdict(req.filter), "bbox": bbox})
    sel = apply_filter(df, f)
    ev = to_event_set(sel)
    _progress(progress, "filter", 0.05)
    meta = {
        "software": f"seismic-atlas {__version__}",
        "created_utc": pd.Timestamp.now(tz="UTC").isoformat(),
        "request": req.to_dict(),
        "bbox_lonlat": bbox,
        "coordinate_system": projection_metadata(),
        "units": {"length": "km", "density": "events per km³ (statistical estimate)", "angles": "degrees"},
        "data": {
            "n_events": int(len(sel)),
            "n_fixed_depth": int(sel["depth_fixed"].sum()),
            "sources": sel["source"].value_counts().to_dict(),
            "time_range": [sel["time"].min().isoformat(), sel["time"].max().isoformat()] if len(sel) else None,
            "magnitude_range": [float(sel["magnitude"].min()), float(sel["magnitude"].max())] if len(sel) else None,
        },
        "integrity": {
            "density_volumes": "statistical reconstruction (KDE) of hypocentre density — not fault geometry",
            "tubes": "geometric representation of clustered seismicity; radius = spatial dispersion",
            "planes": "experimental best-fit planes through clustered hypocentres; not confirmed faults",
            "vertical_exaggeration": "visualisation only; all values here are true-scale",
        },
    }
    result = ReconResult(key, meta, [], [], [], [], None, None)
    if len(sel) == 0:
        meta["timing_s"] = time.time() - t_start
        return result

    # ---------------------------------------------------------------- grid
    x0, y0 = to_xy(np.array([bbox[0], bbox[2], bbox[0], bbox[2]]), np.array([bbox[1], bbox[1], bbox[3], bbox[3]]))
    kp = req.kde.validate()
    ev_used = prepare_events(ev, kp)
    if req.max_grid_depth_km:
        zmax = req.max_grid_depth_km
    else:
        zmax = float(np.percentile(-ev_used.xyz[:, 2], 99.5)) + 3 * max(kp.bandwidth_v_km, kp.fixed_depth_sigma_km
                                                                           if kp.fixed_depth_mode == "inflate" else 0)
    zmax = float(np.clip(zmax, 10, 700))
    pad = 2.5 * kp.bandwidth_h_km
    xmin, xmax = max(x0.min(), ev.xyz[:, 0].min() - pad), min(x0.max(), ev.xyz[:, 0].max() + pad)
    ymin, ymax = max(y0.min(), ev.xyz[:, 1].min() - pad), min(y0.max(), ev.xyz[:, 1].max() + pad)
    grid = make_grid(xmin, xmax, ymin, ymax, -zmax, 0.0, req.resolution_km,
                     req.vertical_resolution_km or req.resolution_km / 2, req.max_voxels)
    meta["grid"] = {**grid.to_dict(), "requested_resolution_km": req.resolution_km,
                    "effective_resolution_km": grid.dx, "n_voxels": int(np.prod(grid.shape))}
    result.grid = grid

    labels = None
    if "isosurface" in req.algorithms or req.bootstrap:
        rho, diag = kde3d(grid, ev, kp, cancel)
        meta["kde"] = diag
        result.density = rho
        _progress(progress, "kde", 0.35)
        stability = None
        if req.bootstrap:
            tau0 = resolve_threshold(rho, sample(grid, rho, ev_used.xyz), req.iso)
            rng = np.random.default_rng(req.tubes.seed)
            acc = np.zeros(grid.shape, np.float32)
            for b in range(req.bootstrap):
                if cancel and cancel():
                    raise InterruptedError
                rb, _ = kde3d(grid, ev, kp, cancel, resample_weights=rng.poisson(1.0, len(ev)).astype(float))
                acc += rb >= tau0
                _progress(progress, "bootstrap", 0.35 + 0.3 * (b + 1) / req.bootstrap)
            stability = acc / req.bootstrap
            result.stability = stability
            meta["bootstrap"] = {"replicates": req.bootstrap, "method": "Poisson bootstrap of event weights",
                                 "stability": "fraction of replicates with ρ ≥ τ at each voxel"}
        if "isosurface" in req.algorithms:
            fine = None
            if req.iso.bridge_check:
                kf = KDEParams(**{**kp.to_dict(), "bandwidth_h_km": max(kp.bandwidth_h_km / 2, 2.0),
                                  "bandwidth_v_km": max(kp.bandwidth_v_km / 2, 1.0)})
                rho_f, _ = kde3d(grid, ev, kf, cancel)
                fine = event_labels(grid, rho_f, ev_used, req.iso)
                del rho_f
            meshes, structures, tau = extract_structures(grid, rho, ev_used, req.iso, kp.bandwidth_h_km,
                                                         stability, cancel, fine)
            result.meshes, result.structures = meshes, structures
            enclosed = float((sample(grid, rho, ev_used.xyz) >= tau).mean())
            meta["isosurface"] = {"tau_per_km3": tau, "n_structures": len(structures),
                                  "fraction_events_enclosed": enclosed,
                                  "events_in_kept_structures": int(sum(s["n_events"] for s in structures))}
            for m, s in zip(meshes, structures):
                m.meta.update({"n_events": s["n_events"]})
        _progress(progress, "isosurface", 0.7)

    if "tubes" in req.algorithms or "planes" in req.algorithms:
        # Clustering, centre-lines and planes depend on the vertical position of each event, so
        # fixed-depth solutions (whose depth is an analyst default, not a measurement) are never used.
        ev_c = ev.subset(~ev.depth_fixed) if ev.depth_fixed is not None else ev
        labels = hdbscan_clusters(ev_c.xyz, req.tubes.min_cluster_size, req.tubes.min_samples,
                                  req.tubes.max_points, req.tubes.seed)
        meta["clustering"] = {"method": "HDBSCAN (scikit-learn)", "n_clusters": int(labels.max() + 1),
                              "noise_fraction": float((labels == -1).mean()),
                              "n_events_clustered_input": int(len(ev_c)),
                              "excluded_fixed_depth": int(len(ev) - len(ev_c))}
        _progress(progress, "clustering", 0.8)
        if "tubes" in req.algorithms:
            tr = reconstruct_tubes(ev_c, req.tubes, labels, cancel)
            result.tubes = tr["branches"]
            meta["tubes"] = {"n_branches": len(tr["branches"]), "n_skipped_non_tubular": len(tr["skipped_non_tubular"]),
                             "skipped_non_tubular": tr["skipped_non_tubular"][:50]}
        if "planes" in req.algorithms:
            focal = [m if isinstance(m, str) and m else None for m in sel["focal_mechanism"].astype(object).tolist()]
            focal = [m for m, fx in zip(focal, sel["depth_fixed"]) if not fx]
            result.planes = estimate_planes(ev_c, labels, req.planes, focal, cancel)
            meta["planes"] = {"n_planes": len(result.planes), "status": "experimental"}
    _progress(progress, "done", 1.0)
    meta["timing_s"] = round(time.time() - t_start, 2)
    return result


# ------------------------------------------------------------------ serialisation / cache
def density_quantised(result: ReconResult) -> tuple[bytes, dict]:
    """uint8 log-quantised density for client-side preview isosurfacing."""
    rho = result.density
    tau = result.meta.get("isosurface", {}).get("tau_per_km3") or float(rho.max()) * 0.1
    hi = float(np.log10(max(rho.max(), 1e-12)))
    lo = float(np.log10(max(tau, 1e-12))) - 1.5
    q = np.clip((np.log10(np.maximum(rho, 1e-30)) - lo) / max(hi - lo, 1e-6) * 254 + 1, 0, 255)
    q[rho <= 10 ** lo] = 0
    return q.astype(np.uint8).tobytes(), {"encoding": "uint8 log10: rho = 10^(lo + (q-1)/254*(hi-lo)); q=0 → below lo",
                                          "log10_lo": lo, "log10_hi": hi, "shape_zyx": list(rho.shape),
                                          "grid": result.grid.to_dict(), "tau_per_km3": tau}


def _jsonable(o):
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, np.bool_):
        return bool(o)
    return str(o)


def save_result(result: ReconResult, root: Path | None = None) -> Path:
    d = (root or cache_dir() / "recon") / result.key
    d.mkdir(parents=True, exist_ok=True)
    (d / "meshes.bin").write_bytes(pack_meshes(result.meshes, {"structures": result.structures}))
    (d / "tubes.json").write_text(json.dumps(result.tubes, default=_jsonable))
    (d / "planes.json").write_text(json.dumps(result.planes, default=_jsonable))
    (d / "structures.json").write_text(json.dumps(result.structures, default=_jsonable))
    if result.density is not None:
        np.save(d / "density.npy", result.density)
        qb, qmeta = density_quantised(result)
        (d / "density.u8").write_bytes(qb)
        (d / "density.json").write_text(json.dumps(qmeta))
    if result.stability is not None:
        np.save(d / "stability.npy", result.stability)
    (d / "meta.json").write_text(json.dumps(result.meta, default=_jsonable, indent=1))
    return d


def result_dir(key: str) -> Path:
    return cache_dir() / "recon" / key
