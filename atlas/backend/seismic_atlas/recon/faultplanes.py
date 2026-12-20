"""Method D — experimental fault-plane estimation from clustered hypocentres.

For each HDBSCAN cluster: RANSAC plane fit → PCA refit on inliers → robust
covariance (Minimum Covariance Determinant) → bootstrap stability of the
normal → strike/dip (right-hand rule), in-plane extent (convex hull of
inliers), depth range and residuals. Where focal mechanisms exist, the
angular misfit between the fitted plane and the closest nodal plane is
reported.

These planes are geometric summaries of where earthquakes occurred. They
are not confirmed fault surfaces.
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass

import numpy as np
from scipy.spatial import ConvexHull, QhullError
from sklearn.covariance import MinCovDet

from ..geo.projection import to_lonlat
from .clustering import shape_descriptors
from .kde import EventSet


@dataclass
class PlaneParams:
    min_events: int = 60
    ransac_iterations: int = 400
    inlier_threshold_km: float = 2.5
    min_inlier_fraction: float = 0.5
    min_flatness: float = 0.6  # 1 − σ3/σ2: thinness normal to the plane relative to its minor in-plane axis
    # Explicit geometric assumption: candidate planes shallower than this dip are rejected.
    # Clustered crustal seismicity is usually much wider laterally than the seismogenic layer
    # is thick, so an unconstrained fit tends to return the (horizontal) depth distribution
    # instead of a fault. Set to 0 to disable; the unconstrained dip is always reported.
    min_dip_deg: float = 30.0
    bootstrap: int = 40
    seed: int = 0

    def to_dict(self) -> dict:
        return asdict(self)


def normal_to_strike_dip(n: np.ndarray) -> tuple[float, float]:
    n = np.asarray(n, float)
    n = n / np.linalg.norm(n)
    if n[2] < 0:
        n = -n  # upward normal
    dip = float(np.degrees(np.arccos(np.clip(n[2], -1, 1))))
    dip_dir = float(np.degrees(np.arctan2(n[0], n[1])) % 360)  # azimuth of horizontal component
    strike = (dip_dir - 90.0) % 360
    return strike, dip


def strike_dip_to_normal(strike: float, dip: float) -> np.ndarray:
    s, d = np.radians(strike), np.radians(dip)
    dd = s + np.pi / 2
    return np.array([np.sin(d) * np.sin(dd), np.sin(d) * np.cos(dd), np.cos(d)])


def plane_angle(n1: np.ndarray, n2: np.ndarray) -> float:
    c = abs(float(np.dot(n1, n2) / (np.linalg.norm(n1) * np.linalg.norm(n2))))
    return float(np.degrees(np.arccos(np.clip(c, 0, 1))))


def _fit(P: np.ndarray):
    c = P.mean(axis=0)
    _, s, vt = np.linalg.svd(P - c, full_matrices=False)
    return c, vt[2], vt, s


def ransac_plane(P: np.ndarray, iters: int, thr: float, rng: np.random.Generator, min_dip_deg: float = 0.0):
    best = None
    n = len(P)
    max_nz = np.cos(np.radians(min_dip_deg))
    for _ in range(iters):
        i = rng.choice(n, 3, replace=False)
        nrm = np.cross(P[i[1]] - P[i[0]], P[i[2]] - P[i[0]])
        nn = np.linalg.norm(nrm)
        if nn < 1e-9:
            continue
        nrm /= nn
        if abs(nrm[2]) > max_nz + 1e-12:
            continue
        inl = np.abs((P - P[i[0]]) @ nrm) <= thr
        if best is None or inl.sum() > best.sum():
            best = inl
    return best


def estimate_planes(ev: EventSet, labels: np.ndarray, p: PlaneParams, focal: list | None = None,
                    cancel=None) -> list[dict]:
    rng = np.random.default_rng(p.seed)
    planes = []
    for c in sorted(set(labels.tolist()) - {-1}):
        if cancel and cancel():
            raise InterruptedError
        idx = np.nonzero(labels == c)[0]
        if len(idx) < p.min_events:
            continue
        P = ev.xyz[idx]
        _, n_unc, _, _ = _fit(P)
        dip_unconstrained = normal_to_strike_dip(n_unc)[1]
        inl = ransac_plane(P, p.ransac_iterations, p.inlier_threshold_km, rng, p.min_dip_deg)
        if inl is None or inl.mean() < p.min_inlier_fraction:
            continue
        Q = P[inl]
        sub = Q if len(Q) <= 4000 else Q[rng.choice(len(Q), 4000, replace=False)]
        try:
            mcd = MinCovDet(random_state=p.seed).fit(sub)
            w, v = np.linalg.eigh(mcd.covariance_)
            centre = mcd.location_
        except ValueError:
            w, v = np.linalg.eigh(np.cov(sub.T))
            centre = sub.mean(axis=0)
        order = np.argsort(w)[::-1]
        w, v = w[order], v[:, order]
        desc = {k: float(np.ravel(val)[0]) for k, val in shape_descriptors(w[None, :]).items()}
        desc["flatness"] = float(1 - np.sqrt(max(w[2], 0)) / max(np.sqrt(max(w[1], 0)), 1e-9))
        if not desc["flatness"] >= p.min_flatness:
            continue
        normal = v[:, 2]
        strike, dip = normal_to_strike_dip(normal)
        if dip < p.min_dip_deg - 5:  # robust refit drifted back to the layer geometry
            continue
        resid = (Q - centre) @ (normal / np.linalg.norm(normal))
        # bootstrap stability of the normal
        angles = []
        for _ in range(p.bootstrap):
            b = Q[rng.integers(0, len(Q), len(Q))]
            _, nb, _, _ = _fit(b)
            angles.append(plane_angle(normal, nb))
        # in-plane extent: axes along strike and down-dip
        n_up = normal if normal[2] >= 0 else -normal
        s_vec = np.array([np.sin(np.radians(strike)), np.cos(np.radians(strike)), 0.0])
        d_vec = np.cross(n_up, s_vec)
        uv = np.column_stack([(Q - centre) @ s_vec, (Q - centre) @ d_vec])
        lo, hi = np.percentile(uv, 2, axis=0), np.percentile(uv, 98, axis=0)
        core = np.all((uv >= lo) & (uv <= hi), axis=1)
        try:
            hull = ConvexHull(uv[core])
            poly2 = uv[core][hull.vertices]
        except (QhullError, ValueError):
            poly2 = np.array([[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]])
        poly3 = centre + poly2[:, :1] * s_vec + poly2[:, 1:2] * d_vec
        poly3[:, 2] = np.minimum(poly3[:, 2], 0.0)
        lon, lat = to_lonlat(centre[0], centre[1])
        rec = {
            "id": f"P{c:03d}", "cluster": int(c), "kind": "estimated_plane_experimental",
            "n_events": int(len(idx)), "n_inliers": int(inl.sum()), "inlier_fraction": float(inl.mean()),
            "strike_deg": strike, "dip_deg": dip,
            "centre": {"x_km": float(centre[0]), "y_km": float(centre[1]), "depth_km": float(-centre[2]),
                       "lon": float(lon), "lat": float(lat)},
            "length_along_strike_km": float(hi[0] - lo[0]), "width_down_dip_km": float(hi[1] - lo[1]),
            "depth_range_km": [float(-poly3[:, 2].max()), float(-poly3[:, 2].min())],
            "rms_residual_km": float(np.sqrt(np.mean(resid ** 2))),
            "normal_bootstrap_deg": {"median": float(np.median(angles)), "p95": float(np.percentile(angles, 95))},
            "shape": desc,
            "dip_unconstrained_deg": dip_unconstrained,
            "assumptions": {"min_dip_deg": p.min_dip_deg, "inlier_threshold_km": p.inlier_threshold_km},
            "warnings": (["cluster geometry is dominated by the horizontal depth distribution; "
                          "dip is constrained by assumption, not by the data"] if dip_unconstrained < 15 else []),
            "confidence": "low" if dip_unconstrained < 15 else
            _confidence(float(np.percentile(angles, 95)), desc["flatness"], float(inl.mean())),
            "polygon": poly3.astype(np.float32),
        }
        if focal is not None:
            rec["focal_mechanism_check"] = _focal_check(rec, [focal[i] for i in idx if focal[i]])
        planes.append(rec)
    return planes


def _confidence(angle95: float, flatness: float, inlier_frac: float) -> str:
    if angle95 < 5 and flatness > 0.8 and inlier_frac > 0.75:
        return "higher"
    if angle95 < 15 and flatness > 0.65:
        return "moderate"
    return "low"


def _focal_check(rec: dict, mechs: list) -> dict | None:
    if not mechs:
        return None
    n_fit = strike_dip_to_normal(rec["strike_deg"], rec["dip_deg"])
    misfits = []
    for m in mechs:
        m = json.loads(m) if isinstance(m, str) else m
        cands = [(m["strike"], m["dip"])]
        if "strike2" in m:
            cands.append((m["strike2"], m["dip2"]))
        misfits.append(min(plane_angle(n_fit, strike_dip_to_normal(s, d)) for s, d in cands))
    return {"n_mechanisms": len(misfits), "median_misfit_deg": float(np.median(misfits))}


__all__ = ["PlaneParams", "estimate_planes", "normal_to_strike_dip", "strike_dip_to_normal", "asdict"]
