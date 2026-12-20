"""Method C — principal-curve / tubular reconstruction of clustered seismicity.

1. HDBSCAN isolates spatially coherent clusters (noise stays unassigned).
2. Each cluster is summarised by node centroids on a regular lattice.
3. Nodes are linked only within `link_radius` — gaps wider than this are never
   bridged, so disconnected structures stay disconnected.
4. A minimum spanning tree of each linked component is pruned of short spurs;
   the remaining tree is split into branches between junctions/endpoints.
5. Each branch is smoothed (fixed-end Laplacian + cubic B-spline) and sampled.
6. Tube radius = RMS perpendicular distance of the events assigned to the curve
   (a measure of spatial dispersion, including location error — not fault-zone
   thickness).
Branches whose neighbourhood PCA is not line-like are not forced into tubes.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
from scipy.interpolate import splev, splprep
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, minimum_spanning_tree
from scipy.spatial import cKDTree

from .clustering import hdbscan_clusters, local_pca, shape_descriptors
from .kde import EventSet
from .mesh import Mesh, vertex_normals


@dataclass
class TubeParams:
    min_cluster_size: int = 80
    min_samples: int = 10
    node_spacing_km: float = 4.0
    link_radius_factor: float = 2.2      # link radius = factor × node spacing
    min_node_events: int = 3
    min_branch_length_km: float = 12.0
    smoothing_iterations: int = 6
    min_linearity: float = 0.35
    radius_min_km: float = 0.5
    sample_spacing_km: float = 1.5
    max_points: int = 60_000
    seed: int = 0

    def to_dict(self) -> dict:
        return asdict(self)


def _nodes(P: np.ndarray, s: float, min_count: int):
    keys = np.floor(P / s).astype(np.int64)
    uniq, inv, cnt = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    cent = np.zeros((len(uniq), 3))
    for k in range(3):
        cent[:, k] = np.bincount(inv, weights=P[:, k], minlength=len(uniq)) / cnt
    ok = cnt >= min_count
    return cent[ok], cnt[ok]


def _prune(adj: dict[int, set], pos: np.ndarray, min_len: float, passes: int = 6) -> None:
    """Remove spurs: leaf chains shorter than `min_len` that end at a junction."""
    for _ in range(passes):
        changed = False
        for leaf in [n for n, nb in adj.items() if len(nb) == 1]:
            if leaf not in adj or len(adj[leaf]) != 1:
                continue
            chain, prev, cur, length = [leaf], None, leaf, 0.0
            while True:
                nxt = [m for m in adj[cur] if m != prev]
                if not nxt:
                    break
                prev, cur = cur, nxt[0]
                length += float(np.linalg.norm(pos[cur] - pos[prev]))
                if len(adj[cur]) != 2:
                    break
                chain.append(cur)
            if len(adj[cur]) > 2 and length < min_len:
                for n in chain:
                    for m in adj.pop(n, set()):
                        if m in adj:
                            adj[m].discard(n)
                changed = True
        if not changed:
            break


def _branches(adj: dict[int, set]) -> list[list[int]]:
    """Split a tree into maximal paths whose interior nodes have degree 2."""
    paths, seen = [], set()
    ends = [n for n, nb in adj.items() if len(nb) != 2]
    if not ends and adj:  # a pure cycle cannot come from an MST, but stay safe
        ends = [next(iter(adj))]
    for s in ends:
        for nb in adj[s]:
            edge = frozenset((s, nb))
            if edge in seen:
                continue
            path, prev, cur = [s], s, nb
            seen.add(edge)
            while True:
                path.append(cur)
                if len(adj[cur]) != 2:
                    break
                nxt = [m for m in adj[cur] if m != prev][0]
                seen.add(frozenset((cur, nxt)))
                prev, cur = cur, nxt
            paths.append(path)
    return paths


def _smooth_path(pts: np.ndarray, iterations: int, spacing: float) -> np.ndarray:
    p = pts.astype(float).copy()
    for _ in range(iterations):
        if len(p) > 2:
            p[1:-1] = 0.25 * p[:-2] + 0.5 * p[1:-1] + 0.25 * p[2:]
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    length = seg.sum()
    n = max(int(np.ceil(length / spacing)) + 1, 2)
    if len(p) >= 4:
        keep = np.concatenate([[True], seg > 1e-6])
        p = p[keep]
    if len(p) >= 4:
        tck, _ = splprep(p.T, s=0, k=3)
        return np.column_stack(splev(np.linspace(0, 1, n), tck))
    t = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    tt = np.linspace(0, t[-1], n)
    return np.column_stack([np.interp(tt, t, p[:, k]) for k in range(3)])


def reconstruct_tubes(ev: EventSet, p: TubeParams, labels: np.ndarray | None = None, cancel=None) -> dict:
    xyz = ev.xyz
    if labels is None:
        labels = hdbscan_clusters(xyz, p.min_cluster_size, p.min_samples, p.max_points, p.seed)
    branches, skipped = [], []
    link_r = p.link_radius_factor * p.node_spacing_km
    for c in sorted(set(labels.tolist()) - {-1}):
        if cancel and cancel():
            raise InterruptedError
        sel = np.nonzero(labels == c)[0]
        P = xyz[sel]
        nodes, cnt = _nodes(P, p.node_spacing_km, p.min_node_events)
        if len(nodes) < 3:
            continue
        pairs = cKDTree(nodes).query_pairs(link_r, output_type="ndarray")
        if len(pairs) == 0:
            continue
        w = np.linalg.norm(nodes[pairs[:, 0]] - nodes[pairs[:, 1]], axis=1)
        g = coo_matrix((w, (pairs[:, 0], pairs[:, 1])), shape=(len(nodes), len(nodes)))
        ncomp, comp = connected_components(g, directed=False)
        mst = minimum_spanning_tree(g).tocoo()
        adj: dict[int, set] = {i: set() for i in range(len(nodes))}
        for a, b in zip(mst.row, mst.col):
            adj[a].add(b)
            adj[b].add(a)
        adj = {k: v for k, v in adj.items() if v}
        _prune(adj, nodes, p.min_branch_length_km)
        curves = []
        for path in _branches(adj):
            pts = nodes[path]
            if np.linalg.norm(np.diff(pts, axis=0), axis=1).sum() < p.min_branch_length_km * 0.5:
                continue
            curves.append((path, _smooth_path(pts, p.smoothing_iterations, p.sample_spacing_km)))
        if not curves:
            continue
        # Assign cluster events to the nearest curve sample; radius = RMS perpendicular offset.
        all_s = np.concatenate([cv for _, cv in curves])
        owner = np.concatenate([np.full(len(cv), k) for k, (_, cv) in enumerate(curves)])
        d, j = cKDTree(all_s).query(P, distance_upper_bound=link_r)
        ok = np.isfinite(d)
        for k, (path, cv) in enumerate(curves):
            mine = ok & (owner[np.minimum(j, len(owner) - 1)] == k)
            offs = np.cumsum([0] + [len(c2) for _, c2 in curves])[k]
            local = j[mine] - offs
            sq = np.bincount(local, weights=d[mine] ** 2, minlength=len(cv))
            n_s = np.bincount(local, minlength=len(cv)).astype(float)
            win = np.ones(5)
            rms = np.sqrt(np.convolve(sq, win, "same") / np.maximum(np.convolve(n_s, win, "same"), 1))
            has = np.convolve(n_s, win, "same") > 0
            if has.sum() >= 2:
                rms = np.interp(np.arange(len(cv)), np.nonzero(has)[0], rms[has])
            radius = np.maximum(rms, p.radius_min_km)
            ev_pts = P[mine]
            evals, _, _ = local_pca(ev_pts, cv[:: max(len(cv) // 8, 1)], radius=max(2 * p.node_spacing_km, 5.0))
            lin = float(np.nanmean(shape_descriptors(evals)["linearity"])) if np.isfinite(evals).any() else float("nan")
            length = float(np.linalg.norm(np.diff(cv, axis=0), axis=1).sum())
            rec = {"id": f"T{c:03d}-{k:02d}", "cluster": int(c), "n_events": int(mine.sum()),
                   "length_km": length, "linearity": lin,
                   "radius_km": {"min": float(radius.min()), "median": float(np.median(radius)), "max": float(radius.max())},
                   "depth_range_km": [float(-cv[:, 2].max()), float(-cv[:, 2].min())],
                   "points": cv.astype(np.float32), "radii": radius.astype(np.float32),
                   "n_linked_components_in_cluster": int(ncomp)}
            if mine.sum() < p.min_cluster_size // 2 or not (lin >= p.min_linearity):
                skipped.append({k2: v for k2, v in rec.items() if k2 not in ("points", "radii")})
                continue
            branches.append(rec)
    n_clusters = len(set(labels.tolist()) - {-1})
    return {"branches": branches, "skipped_non_tubular": skipped, "labels": labels,
            "n_clusters": n_clusters, "noise_fraction": float((labels == -1).mean()) if len(labels) else 0.0}


def tube_mesh(points: np.ndarray, radii: np.ndarray, segments: int = 12, radius_scale: float = 1.0) -> Mesh:
    """Variable-radius tube around a polyline using parallel-transport frames, with end caps."""
    pts = np.asarray(points, float)
    n = len(pts)
    t = np.gradient(pts, axis=0)
    t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-9)
    ref = np.array([0, 0, 1.0]) if abs(t[0, 2]) < 0.9 else np.array([1.0, 0, 0])
    nvec = np.cross(t[0], ref)
    nvec /= np.linalg.norm(nvec)
    normals = np.zeros_like(pts)
    for i in range(n):
        if i:
            nvec = nvec - np.dot(nvec, t[i]) * t[i]
            nn = np.linalg.norm(nvec)
            nvec = nvec / nn if nn > 1e-9 else normals[i - 1]
        normals[i] = nvec
    binorm = np.cross(t, normals)
    ang = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    ring = (np.cos(ang)[None, :, None] * normals[:, None, :] + np.sin(ang)[None, :, None] * binorm[:, None, :])
    verts = pts[:, None, :] + ring * (np.asarray(radii)[:, None, None] * radius_scale)
    v = verts.reshape(-1, 3)
    faces = []
    for i in range(n - 1):
        for k in range(segments):
            a, b = i * segments + k, i * segments + (k + 1) % segments
            c, d = a + segments, b + segments
            faces += [(a, c, b), (b, c, d)]
    c0, c1 = len(v), len(v) + 1
    v = np.vstack([v, pts[0], pts[-1]])
    for k in range(segments):
        faces.append((c0, (k + 1) % segments, k))
        base = (n - 1) * segments
        faces.append((c1, base + k, base + (k + 1) % segments))
    f = np.asarray(faces, np.uint32)
    v = v.astype(np.float32)
    return Mesh(v, f, vertex_normals(v, f))
