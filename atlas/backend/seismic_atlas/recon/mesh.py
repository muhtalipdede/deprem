"""Triangle-mesh utilities: Taubin smoothing, decimation, normals, components, binary packing."""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field

import numpy as np
from scipy.sparse import coo_matrix, csr_matrix
from scipy.sparse.csgraph import connected_components


@dataclass
class Mesh:
    vertices: np.ndarray  # (V,3) float32, km (x, y, z up) — physical, never exaggerated
    faces: np.ndarray     # (F,3) uint32
    normals: np.ndarray | None = None
    attributes: dict[str, np.ndarray] = field(default_factory=dict)  # per-vertex scalars
    meta: dict = field(default_factory=dict)

    @property
    def n_vertices(self) -> int:
        return int(len(self.vertices))

    @property
    def n_faces(self) -> int:
        return int(len(self.faces))


def vertex_adjacency(n: int, faces: np.ndarray) -> csr_matrix:
    f = faces.astype(np.int64)
    i = np.concatenate([f[:, 0], f[:, 1], f[:, 2], f[:, 1], f[:, 2], f[:, 0]])
    j = np.concatenate([f[:, 1], f[:, 2], f[:, 0], f[:, 0], f[:, 1], f[:, 2]])
    a = coo_matrix((np.ones(len(i)), (i, j)), shape=(n, n)).tocsr()
    a.data[:] = 1.0
    return a


def taubin_smooth(v: np.ndarray, faces: np.ndarray, iterations: int = 10, lam: float = 0.5,
                  mu: float = -0.53) -> np.ndarray:
    """Taubin λ|μ smoothing (volume-preserving low-pass filter)."""
    if iterations <= 0 or len(faces) == 0:
        return v
    a = vertex_adjacency(len(v), faces)
    deg = np.asarray(a.sum(axis=1)).ravel()
    deg[deg == 0] = 1
    v = v.astype(np.float64).copy()
    for _ in range(iterations):
        for f in (lam, mu):
            v += f * (a @ v / deg[:, None] - v)
    return v


def vertex_normals(v: np.ndarray, faces: np.ndarray) -> np.ndarray:
    tri = v[faces]
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])  # area-weighted
    n = np.zeros_like(v, dtype=np.float64)
    for k in range(3):
        np.add.at(n, faces[:, k], fn)
    norm = np.linalg.norm(n, axis=1, keepdims=True)
    norm[norm == 0] = 1
    return (n / norm).astype(np.float32)


def decimate(v: np.ndarray, faces: np.ndarray, target_reduction: float):
    if target_reduction <= 0 or len(faces) < 200:
        return v, faces
    try:
        import fast_simplification
    except ImportError:  # pragma: no cover - optional dependency
        return v, faces
    v2, f2 = fast_simplification.simplify(v.astype(np.float32), faces.astype(np.int32),
                                          target_reduction=float(min(target_reduction, 0.95)))
    return v2, f2.astype(np.uint32)


def face_components(n_vertices: int, faces: np.ndarray) -> tuple[int, np.ndarray]:
    a = vertex_adjacency(n_vertices, faces)
    return connected_components(a, directed=False)


def mesh_area(v: np.ndarray, f: np.ndarray) -> float:
    tri = v[f]
    return float(0.5 * np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1).sum())


# ---------------------------------------------------------------- binary transfer
MAGIC = b"SAM1"


def pack_meshes(meshes: list[Mesh], header_extra: dict | None = None) -> bytes:
    """SAM1 container: magic, uint32 header length, JSON header (4-byte padded),
    then per mesh: float32 positions, float32 normals, uint32 indices, float32 attributes.
    Offsets in the header are relative to the start of the binary body."""
    entries, blobs, offset = [], [], 0

    def add(arr: np.ndarray, dtype) -> dict:
        nonlocal offset
        b = np.ascontiguousarray(arr, dtype=dtype).tobytes()
        rec = {"offset": offset, "length": len(b)}
        blobs.append(b)
        offset += len(b)
        return rec

    for m in meshes:
        normals = m.normals if m.normals is not None else vertex_normals(m.vertices, m.faces)
        e = {"meta": m.meta, "n_vertices": m.n_vertices, "n_faces": m.n_faces,
             "positions": add(m.vertices, "<f4"), "normals": add(normals, "<f4"),
             "indices": add(m.faces, "<u4"), "attributes": {}}
        for k, a in m.attributes.items():
            e["attributes"][k] = add(a, "<f4")
        entries.append(e)
    header = json.dumps({"meshes": entries, **(header_extra or {})}, default=_json_default).encode()
    header += b" " * ((4 - len(header) % 4) % 4)
    return MAGIC + struct.pack("<I", len(header)) + header + b"".join(blobs)


def unpack_meshes(buf: bytes) -> tuple[list[Mesh], dict]:
    assert buf[:4] == MAGIC
    hl = struct.unpack("<I", buf[4:8])[0]
    header = json.loads(buf[8:8 + hl])
    body = memoryview(buf)[8 + hl:]

    def get(rec, dtype, cols):
        a = np.frombuffer(body[rec["offset"]:rec["offset"] + rec["length"]], dtype=dtype)
        return a.reshape(-1, cols) if cols > 1 else a

    out = []
    for e in header["meshes"]:
        out.append(Mesh(get(e["positions"], "<f4", 3), get(e["indices"], "<u4", 3), get(e["normals"], "<f4", 3),
                        {k: get(r, "<f4", 1) for k, r in e["attributes"].items()}, e["meta"]))
    return out, {k: v for k, v in header.items() if k != "meshes"}


def _json_default(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return None if not np.isfinite(o) else float(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, np.bool_):
        return bool(o)
    raise TypeError(type(o))
