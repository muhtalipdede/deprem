"""Spatial clustering (HDBSCAN) shared by tubular and fault-plane reconstruction."""
from __future__ import annotations

import numpy as np
from scipy.spatial import cKDTree
from sklearn.cluster import HDBSCAN


def hdbscan_clusters(xyz: np.ndarray, min_cluster_size: int = 40, min_samples: int = 10,
                     max_points: int = 40_000, seed: int = 0, attach_radius_km: float = 5.0) -> np.ndarray:
    """Return cluster labels (−1 = noise). Large inputs are clustered on a reproducible
    random subsample; remaining events join the cluster of their nearest clustered
    neighbour when it lies within `attach_radius_km`, otherwise they stay noise."""
    n = len(xyz)
    if n < max(min_cluster_size, 5):
        return np.full(n, -1)
    if n > max_points:
        rng = np.random.default_rng(seed)
        sub = np.sort(rng.choice(n, max_points, replace=False))
    else:
        sub = np.arange(n)
    scale = len(sub) / n
    model = HDBSCAN(min_cluster_size=max(int(min_cluster_size * scale), 15),
                    min_samples=max(int(min_samples * max(scale, 0.3)), 3), cluster_selection_method="eom")
    lab_sub = model.fit_predict(xyz[sub])
    labels = np.full(n, -1)
    labels[sub] = lab_sub
    if len(sub) < n:
        clustered = sub[lab_sub >= 0]
        if len(clustered):
            tree = cKDTree(xyz[clustered])
            rest = np.setdiff1d(np.arange(n), sub)
            d, j = tree.query(xyz[rest], distance_upper_bound=attach_radius_km)
            ok = np.isfinite(d)
            labels[rest[ok]] = labels[clustered[j[ok]]]
    return labels


def local_pca(xyz: np.ndarray, centres: np.ndarray, radius: float, min_pts: int = 8):
    """Eigen-decomposition of the neighbourhood covariance around each centre.
    Returns eigenvalues (descending, (M,3)), eigenvectors (M,3,3; columns), counts."""
    tree = cKDTree(xyz)
    neigh = tree.query_ball_point(centres, r=radius)
    evals = np.full((len(centres), 3), np.nan)
    evecs = np.full((len(centres), 3, 3), np.nan)
    counts = np.zeros(len(centres), int)
    for i, nb in enumerate(neigh):
        counts[i] = len(nb)
        if len(nb) < min_pts:
            continue
        c = np.cov(xyz[nb].T)
        w, v = np.linalg.eigh(c)
        evals[i] = w[::-1]
        evecs[i] = v[:, ::-1]
    return evals, evecs, counts


def shape_descriptors(evals: np.ndarray) -> dict:
    """Linearity, planarity, sphericity from (λ1 ≥ λ2 ≥ λ3) of the covariance (Demantké 2011)."""
    l1, l2, l3 = (np.sqrt(np.maximum(evals[..., k], 0)) for k in range(3))
    l1 = np.where(l1 > 0, l1, np.nan)
    return {"linearity": (l1 - l2) / l1, "planarity": (l2 - l3) / l1, "sphericity": l3 / l1}
