"""Scientific exports. All geometry is written in true-scale projected kilometres
(no vertical exaggeration); metadata travels with every file."""
from __future__ import annotations

import base64
import io
import json
import struct

import numpy as np
import pandas as pd

from ..recon.grid import Grid
from ..recon.mesh import Mesh


# ------------------------------------------------------------------ catalog
def catalog_csv(df: pd.DataFrame, meta: dict) -> bytes:
    buf = io.StringIO()
    for k, v in meta.items():
        buf.write(f"# {k}: {json.dumps(v, default=str)}\n")
    out = df.copy()
    out["time"] = out["time"].dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    out.to_csv(buf, index=False)
    return buf.getvalue().encode()


def catalog_geojson(df: pd.DataFrame, meta: dict) -> bytes:
    feats = []
    for r in df.itertuples(index=False):
        props = {k: (None if pd.isna(v) else v) for k, v in r._asdict().items()
                 if k not in ("latitude", "longitude")}
        props["time"] = r.time.isoformat()
        props["depth_fixed"] = bool(r.depth_fixed)
        feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [r.longitude, r.latitude, -r.depth_km]},
                      "properties": props})
    return json.dumps({"type": "FeatureCollection", "metadata": meta, "features": feats}, default=str).encode()


# ------------------------------------------------------------------ meshes
def meshes_obj(meshes: list[Mesh], meta: dict) -> bytes:
    lines = [f"# Türkiye 3D Seismic Atlas — {json.dumps(meta, default=str)}", "# units: km, x east, y north, z up"]
    off = 1
    for m in meshes:
        lines.append(f"o {m.meta.get('id', 'mesh')}")
        lines += [f"v {x:.4f} {y:.4f} {z:.4f}" for x, y, z in m.vertices]
        if m.normals is not None:
            lines += [f"vn {x:.4f} {y:.4f} {z:.4f}" for x, y, z in m.normals]
            lines += [f"f {a + off}//{a + off} {b + off}//{b + off} {c + off}//{c + off}" for a, b, c in m.faces]
        else:
            lines += [f"f {a + off} {b + off} {c + off}" for a, b, c in m.faces]
        off += m.n_vertices
    return ("\n".join(lines) + "\n").encode()


def meshes_vtk(meshes: list[Mesh], meta: dict) -> bytes:
    """Legacy-ASCII VTK PolyData with per-vertex attributes and a structure-index scalar."""
    v = np.concatenate([m.vertices for m in meshes]) if meshes else np.zeros((0, 3))
    faces, sid, off = [], [], 0
    attrs: dict[str, list] = {}
    keys = sorted({k for m in meshes for k in m.attributes})
    for i, m in enumerate(meshes):
        faces.append(m.faces + off)
        sid.append(np.full(m.n_vertices, i))
        for k in keys:
            attrs.setdefault(k, []).append(m.attributes.get(k, np.full(m.n_vertices, np.nan)))
        off += m.n_vertices
    f = np.concatenate(faces) if faces else np.zeros((0, 3), int)
    out = ["# vtk DataFile Version 3.0", f"Turkiye Seismic Atlas {json.dumps(meta, default=str)[:200]}", "ASCII",
           "DATASET POLYDATA", f"POINTS {len(v)} float"]
    out += [f"{x:.4f} {y:.4f} {z:.4f}" for x, y, z in v]
    out.append(f"POLYGONS {len(f)} {len(f) * 4}")
    out += [f"3 {a} {b} {c}" for a, b, c in f]
    out.append(f"POINT_DATA {len(v)}")
    out += ["SCALARS structure_index int 1", "LOOKUP_TABLE default"]
    out += [str(int(s)) for s in (np.concatenate(sid) if sid else [])]
    for k in keys:
        out += [f"SCALARS {k} float 1", "LOOKUP_TABLE default"]
        out += [f"{x:.4f}" for x in np.concatenate(attrs[k])]
    return ("\n".join(out) + "\n").encode()


def meshes_glb(meshes: list[Mesh], meta: dict, colors: dict[str, tuple] | None = None) -> bytes:
    """Minimal glTF 2.0 binary: one node per mesh, POSITION/NORMAL/indices, metadata in extras.
    glTF is Y-up, so (x, y, z) → (x, z, −y)."""
    bin_parts, views, accessors, gmeshes, nodes, materials = [], [], [], [], [], []
    offset = 0

    def add(arr: np.ndarray, target: int, comp: int, typ: str, minmax: bool = False) -> int:
        nonlocal offset
        b = np.ascontiguousarray(arr).tobytes()
        pad = (4 - len(b) % 4) % 4
        bin_parts.append(b + b"\0" * pad)
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(b), "target": target})
        offset += len(b) + pad
        acc = {"bufferView": len(views) - 1, "componentType": comp, "count": int(len(arr)), "type": typ}
        if minmax:
            acc["min"] = arr.min(axis=0).astype(float).tolist()
            acc["max"] = arr.max(axis=0).astype(float).tolist()
        accessors.append(acc)
        return len(accessors) - 1

    for i, m in enumerate(meshes):
        v = np.column_stack([m.vertices[:, 0], m.vertices[:, 2], -m.vertices[:, 1]]).astype(np.float32)
        n = m.normals if m.normals is not None else np.zeros_like(m.vertices)
        n = np.column_stack([n[:, 0], n[:, 2], -n[:, 1]]).astype(np.float32)
        pa = add(v, 34962, 5126, "VEC3", True)
        na = add(n, 34962, 5126, "VEC3")
        ia = add(m.faces.astype(np.uint32).ravel(), 34963, 5125, "SCALAR")
        col = (colors or {}).get(m.meta.get("kind", ""), (1.0, 0.62, 0.2, 0.85))
        materials.append({"pbrMetallicRoughness": {"baseColorFactor": list(col), "metallicFactor": 0.0, "roughnessFactor": 0.6},
                          "alphaMode": "BLEND", "doubleSided": True})
        gmeshes.append({"primitives": [{"attributes": {"POSITION": pa, "NORMAL": na}, "indices": ia, "material": i}],
                        "extras": m.meta})
        nodes.append({"mesh": i, "name": str(m.meta.get("id", f"mesh{i}"))})
    gltf = {"asset": {"version": "2.0", "generator": "seismic-atlas", "extras": meta},
            "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": gmeshes,
            "materials": materials, "accessors": accessors, "bufferViews": views,
            "buffers": [{"byteLength": offset}]}
    js = json.dumps(gltf, default=str).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    binb = b"".join(bin_parts)
    total = 12 + 8 + len(js) + 8 + len(binb)
    return (struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js
            + struct.pack("<II", len(binb), 0x004E4942) + binb)


# ------------------------------------------------------------------ fields
def field_vti(grid: Grid, fields: dict[str, np.ndarray], meta: dict) -> bytes:
    """VTK XML ImageData with base64 binary float32 point data (x fastest)."""
    parts = []
    for name, arr in fields.items():
        a = np.ascontiguousarray(arr, dtype="<f4")  # shape (nz, ny, nx) → x fastest
        raw = a.tobytes()
        enc = base64.b64encode(struct.pack("<I", len(raw)) + raw).decode()
        parts.append(f'<DataArray type="Float32" Name="{name}" format="binary">{enc}</DataArray>')
    ext = f"0 {grid.nx - 1} 0 {grid.ny - 1} 0 {grid.nz - 1}"
    xml = (f'<?xml version="1.0"?>\n<!-- {json.dumps(meta, default=str).replace("--", "- -")} -->\n'
           f'<VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32">'
           f'<ImageData WholeExtent="{ext}" Origin="{grid.x0} {grid.y0} {grid.z0}" Spacing="{grid.dx} {grid.dy} {grid.dz}">'
           f'<Piece Extent="{ext}"><PointData Scalars="{next(iter(fields))}">{"".join(parts)}</PointData></Piece>'
           f'</ImageData></VTKFile>\n')
    return xml.encode()


def field_npz(grid: Grid, fields: dict[str, np.ndarray], meta: dict) -> bytes:
    buf = io.BytesIO()
    z, y, x = grid.axes()
    np.savez_compressed(buf, x_km=x, y_km=y, z_km=z, metadata=np.array(json.dumps(meta, default=str)),
                        **{k: v.astype(np.float32) for k, v in fields.items()})
    return buf.getvalue()
