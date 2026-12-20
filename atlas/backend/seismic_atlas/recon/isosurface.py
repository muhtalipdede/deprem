"""Method B — isosurface extraction ρ(x, y, z) = τ with Marching Cubes.

Superlevel regions {ρ ≥ τ} are labelled into connected structures (6-connectivity,
the conservative choice that does not join regions touching only at a voxel
edge or corner). Each structure is meshed separately so it carries its own
supporting-event statistics; structures with too few supporting events are
discarded as unsupported artefacts.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
from scipy import ndimage
from skimage.measure import marching_cubes

from ..geo.projection import to_lonlat
from .grid import Grid
from .kde import EventSet, sample
from .mesh import Mesh, decimate, taubin_smooth, vertex_normals


@dataclass
class IsoParams:
    threshold_mode: str = "enclosed_fraction"  # enclosed_fraction | absolute | relative
    threshold: float = 0.6                     # fraction of events enclosed / events per km³ / fraction of max
    min_events: int = 15                       # minimum supporting events per structure
    smoothing_iterations: int = 8              # Taubin iterations
    target_faces: int = 250_000                # total face budget across structures
    support_gap_km: float | None = None        # default: 2 × horizontal bandwidth
    bridge_check: bool = True                  # compare against a half-bandwidth reconstruction

    def to_dict(self) -> dict:
        return asdict(self)


def resolve_threshold(rho: np.ndarray, rho_at_events: np.ndarray, p: IsoParams) -> float:
    if p.threshold_mode == "absolute":
        return float(p.threshold)
    if p.threshold_mode == "relative":
        return float(p.threshold * rho.max())
    f = float(np.clip(p.threshold, 0.01, 0.999))
    vals = rho_at_events[rho_at_events > 0]
    if vals.size == 0:
        return float(rho.max() + 1)
    return float(np.quantile(vals, 1.0 - f))


def support_distance(grid: Grid, ev: EventSet) -> np.ndarray:
    """Distance (km) from every voxel centre to the nearest voxel holding an event."""
    occ = np.ones(grid.shape, bool)
    idx = np.round(grid.to_index(ev.xyz)).astype(int)
    ok = np.all((idx >= 0) & (idx < np.array(grid.shape)), axis=1)
    occ[tuple(idx[ok].T)] = False
    return ndimage.distance_transform_edt(occ, sampling=(grid.dz, grid.dy, grid.dx)).astype(np.float32)


def event_labels(grid: Grid, rho: np.ndarray, ev: EventSet, p: IsoParams) -> np.ndarray:
    """Label of the superlevel structure containing each event (0 = none), using the same
    threshold rule as `extract_structures`."""
    tau = resolve_threshold(rho, sample(grid, rho, ev.xyz), p)
    labels, _ = ndimage.label(rho >= tau, structure=ndimage.generate_binary_structure(3, 1))
    idx = np.round(grid.to_index(ev.xyz)).astype(int)
    inside = np.all((idx >= 0) & (idx < np.array(grid.shape)), axis=1)
    out = np.zeros(len(ev), int)
    out[inside] = labels[tuple(idx[inside].T)]
    return out


def extract_structures(grid: Grid, rho: np.ndarray, ev: EventSet, p: IsoParams, bandwidth_h: float,
                       stability: np.ndarray | None = None, cancel=None,
                       fine_labels: np.ndarray | None = None) -> tuple[list[Mesh], list[dict], float]:
    """`fine_labels`: per-event structure labels from a reconstruction at half the bandwidth.
    A structure containing two or more well-supported fine structures exists only because of
    smoothing and is flagged as a possible smoothing bridge."""
    rho_ev = sample(grid, rho, ev.xyz)
    tau = resolve_threshold(rho, rho_ev, p)
    mask = rho >= tau
    labels, n = ndimage.label(mask, structure=ndimage.generate_binary_structure(3, 1))
    if n == 0:
        return [], [], tau

    idx = np.round(grid.to_index(ev.xyz)).astype(int)
    inside = np.all((idx >= 0) & (idx < np.array(grid.shape)), axis=1)
    ev_label = np.zeros(len(ev), int)
    ev_label[inside] = labels[tuple(idx[inside].T)]
    counts = np.bincount(ev_label, minlength=n + 1)
    voxels = np.bincount(labels.ravel(), minlength=n + 1)
    keep = [r for r in range(1, n + 1) if counts[r] >= p.min_events]

    dist = support_distance(grid, ev)
    gap = p.support_gap_km or 2.0 * bandwidth_h
    slices = ndimage.find_objects(labels)
    total_vox = sum(voxels[r] for r in keep) or 1
    meshes, stats = [], []
    zc, yc, xc = grid.axes()
    for rank, r in enumerate(sorted(keep, key=lambda r: -counts[r])):
        if cancel and cancel():
            raise InterruptedError
        sl = slices[r - 1]
        pad = 2
        lo = [max(s.start - pad, 0) for s in sl]
        hi = [min(s.stop + pad, dim) for s, dim in zip(sl, grid.shape)]
        box = tuple(slice(a, b) for a, b in zip(lo, hi))
        own = labels[box] == r
        region = ndimage.binary_dilation(own, iterations=1)
        field = np.where(region & ((labels[box] == r) | (labels[box] == 0)), rho[box], 0.0)
        field = np.pad(field, 1)  # closes surfaces cut by the grid boundary
        try:
            verts, faces, _, _ = marching_cubes(field, level=tau, spacing=(grid.dz, grid.dy, grid.dx),
                                                allow_degenerate=False)
        except (ValueError, RuntimeError):
            continue
        # (z, y, x) → (x, y, z) in km
        verts = verts[:, ::-1] + np.array([grid.x0 + (lo[2] - 1) * grid.dx, grid.y0 + (lo[1] - 1) * grid.dy,
                                           grid.z0 + (lo[0] - 1) * grid.dz])
        verts = np.minimum(verts, np.array([np.inf, np.inf, 0.0]))  # never above sea level
        verts = taubin_smooth(verts, faces, p.smoothing_iterations)
        budget = max(int(p.target_faces * voxels[r] / total_vox), 400)
        if len(faces) > budget:
            verts, faces = decimate(verts, faces, 1.0 - budget / len(faces))
        verts = verts.astype(np.float32)
        faces = faces.astype(np.uint32)
        attrs = {"support_km": sample(grid, dist, verts).astype(np.float32)}
        if stability is not None:
            attrs["stability"] = sample(grid, stability, verts).astype(np.float32)

        vox = labels[box] == r
        vz, vy, vx = np.nonzero(vox)
        zs = zc[lo[0] + vz]
        sup = ev_label == r
        mags = ev.magnitude[sup] if ev.magnitude is not None else np.array([])
        cx, cy = xc[lo[2] + vx].mean(), yc[lo[1] + vy].mean()
        clon, clat = to_lonlat(cx, cy)
        unsupported = float((dist[box][vox] > gap).mean())
        # Density cores: sub-regions above 2τ. Two or more well-supported cores joined only by
        # weakly supported voxels is the signature of a smoothing bridge.
        core_lab, n_core = ndimage.label(vox & (rho[box] >= 2 * tau))
        core_support = np.bincount(core_lab[tuple((np.round(grid.to_index(ev.xyz[sup])).astype(int) - lo).T)]
                                   if sup.any() else np.array([0], int), minlength=n_core + 1)[1:] \
            if n_core else np.array([], int)
        n_cores = int((core_support >= p.min_events).sum())
        n_fine = None
        if fine_labels is not None:
            fl = fine_labels[sup]
            fl = fl[fl > 0]
            n_fine = int((np.bincount(fl)[1:] >= p.min_events).sum()) if fl.size else 0
        st = {
            "id": f"S{rank + 1:03d}",
            "kind": "density_isosurface",
            "n_events": int(counts[r]),
            "n_events_fixed_depth": int(ev.depth_fixed[sup].sum()) if ev.depth_fixed is not None else None,
            "volume_km3": float(voxels[r] * grid.voxel_volume),
            "depth_min_km": float(-zs.max() - grid.dz / 2) if zs.size else None,
            "depth_max_km": float(-zs.min() + grid.dz / 2) if zs.size else None,
            "centroid": {"x_km": float(cx), "y_km": float(cy), "lon": float(clon), "lat": float(clat),
                         "depth_km": float(-zs.mean())},
            "max_density_per_km3": float(rho[box][vox].max()),
            "magnitude_range": [float(np.nanmin(mags)), float(np.nanmax(mags))] if mags.size else None,
            "time_range": [float(ev.t_days[sup].min()), float(ev.t_days[sup].max())]
            if ev.t_days is not None and sup.any() else None,
            "unsupported_volume_fraction": unsupported,
            "n_density_cores": n_cores,
            "n_substructures_at_half_bandwidth": n_fine,
            "possible_smoothing_bridge": bool((n_fine or 0) >= 2 or (n_cores >= 2 and unsupported > 0.15)),
            "mean_support_distance_km": float(attrs["support_km"].mean()) if len(verts) else None,
            "bootstrap_stability": float(attrs["stability"].mean()) if "stability" in attrs and len(verts) else None,
            "n_vertices": int(len(verts)), "n_faces": int(len(faces)),
        }
        meshes.append(Mesh(verts, faces, vertex_normals(verts, faces), attrs, {"id": st["id"], "kind": st["kind"]}))
        stats.append(st)
    return meshes, stats, tau
