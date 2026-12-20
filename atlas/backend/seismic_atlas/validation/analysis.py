"""Validation analyses on real reconstructions: sensitivity, fault-trace comparison,
hypocentre-vs-structure comparison, declustering comparison."""
from __future__ import annotations

import numpy as np
from scipy import ndimage
from shapely import STRtree
from shapely.geometry import LineString, Point

from ..recon.grid import Grid
from ..recon.isosurface import IsoParams, resolve_threshold
from ..recon.kde import EventSet, KDEParams, kde3d, prepare_events, sample


def sensitivity(grid: Grid, ev: EventSet, base: KDEParams, bandwidths=(3, 5, 8, 12, 20, 30),
                fractions=(0.4, 0.5, 0.6, 0.7, 0.8), min_events: int = 15, cancel=None) -> dict:
    """Number of supported structures, enclosed volume and largest-structure share across
    a bandwidth × threshold grid. Rapid merging as h grows signals smoothing bridges."""
    rows = []
    ev_u = prepare_events(ev, base)
    for h in bandwidths:
        if cancel and cancel():
            raise InterruptedError
        p = KDEParams(**{**base.to_dict(), "bandwidth_h_km": h, "bandwidth_v_km": max(h / 2, 1.0)})
        rho, _ = kde3d(grid, ev, p)
        rho_ev = sample(grid, rho, ev_u.xyz)
        for f in fractions:
            tau = resolve_threshold(rho, rho_ev, IsoParams(threshold=f))
            lab, n = ndimage.label(rho >= tau)
            idx = np.round(grid.to_index(ev_u.xyz)).astype(int)
            ok = np.all((idx >= 0) & (idx < np.array(grid.shape)), axis=1)
            cnt = np.bincount(lab[tuple(idx[ok].T)], minlength=n + 1)[1:]
            kept = cnt[cnt >= min_events]
            rows.append({"bandwidth_h_km": h, "bandwidth_v_km": p.bandwidth_v_km, "enclosed_fraction": f,
                         "tau_per_km3": tau, "n_structures": int(len(kept)),
                         "largest_structure_event_share": float(kept.max() / max(kept.sum(), 1)) if len(kept) else 0.0,
                         "volume_km3": float((rho >= tau).sum() * grid.voxel_volume)})
    return {"rows": rows, "note": "Structures that persist across bandwidths/thresholds are better supported; "
                                   "a sharp drop in n_structures with a jump in largest share indicates merging."}


def fault_proximity(points_xy: np.ndarray, fault_lines_xy: list[list[list[float]]]) -> dict:
    """Horizontal distance (km) from points to the nearest mapped surface fault trace."""
    lines = [LineString(ln) for ln in fault_lines_xy if len(ln) >= 2]
    if not lines or len(points_xy) == 0:
        return {"median_km": None}
    tree = STRtree(lines)
    pts = [Point(p) for p in points_xy]
    idx = tree.nearest(pts)
    d = np.array([pts[i].distance(lines[j]) for i, j in enumerate(idx)])
    return {"median_km": float(np.median(d)), "p90_km": float(np.percentile(d, 90)),
            "fraction_within_10km": float((d <= 10).mean()), "n": int(len(d))}


def depth_quantisation_report(depth_km: np.ndarray, fixed: np.ndarray) -> dict:
    d = np.asarray(depth_km)
    frac_integer = float(np.mean(np.isclose(d, np.round(d), atol=1e-3)))
    return {"fixed_depth_fraction": float(np.mean(fixed)), "integer_depth_fraction": frac_integer,
            "depth_percentiles_km": {str(q): float(np.percentile(d, q)) for q in (5, 25, 50, 75, 95)}}
