import io
import json
import struct

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from seismic_atlas.catalog.schema import conform
from seismic_atlas.catalog.store import save_catalog
from seismic_atlas.export import formats
from seismic_atlas.recon.grid import make_grid
from seismic_atlas.recon.tubes import tube_mesh


@pytest.fixture(scope="module")
def client():
    rng = np.random.default_rng(0)
    n = 3000
    # Two real-looking but SYNTHETIC test clusters (test fixture only, never shipped).
    lon = np.concatenate([rng.normal(37.0, 0.05, n // 2), rng.normal(27.0, 0.05, n // 2)])
    lat = np.concatenate([rng.normal(37.5, 0.05, n // 2), rng.normal(38.5, 0.05, n // 2)])
    df = conform(pd.DataFrame({
        "event_id": [f"synthetic:{i}" for i in range(n)],
        "time": pd.date_range("2015-01-01", periods=n, freq="6h", tz="UTC"),
        "latitude": lat, "longitude": lon, "depth_km": rng.uniform(3, 18, n), "magnitude": rng.uniform(1, 4, n),
        "source": "afad",
    }))
    save_catalog(df)
    from seismic_atlas.api.app import app
    return TestClient(app)


def test_health_and_meta(client):
    assert client.get("/api/health").json()["catalog_events"] == 3000
    m = client.get("/api/meta").json()
    assert m["default_exaggeration"] == 5 and "tr" in m["disclaimer"]


def test_points_binary(client):
    r = client.get("/api/catalog/points", params={"min_mag": 2})
    b = r.content
    assert b[:4] == b"SAP1"
    hl = struct.unpack("<I", b[4:8])[0]
    hdr = json.loads(b[8:8 + hl])
    assert 0 < hdr["n"] < 3000 and {c["name"] for c in hdr["columns"]} >= {"x", "y", "z", "mag", "t"}


def test_catalog_exports(client):
    csv = client.get("/api/catalog/export", params={"format": "csv"}).text
    assert csv.startswith("# filter") and "event_id" in csv
    gj = client.get("/api/catalog/export", params={"format": "geojson", "min_mag": 3.5}).json()
    assert gj["type"] == "FeatureCollection" and gj["metadata"]["n_events"] == len(gj["features"])


def test_reconstruct_job_and_exports(client):
    body = {"algorithms": ["isosurface", "tubes", "planes"], "resolution_km": 2.0,
            "kde": {"bandwidth_h_km": 4, "bandwidth_v_km": 3}, "tubes": {"min_cluster_size": 40}}
    from seismic_atlas.api.app import jobs
    from seismic_atlas.recon.pipeline import ReconRequest, run_reconstruction, save_result
    from seismic_atlas.catalog.store import load_catalog
    req = ReconRequest.from_dict(body)
    key = req.cache_key(__import__("seismic_atlas.recon.pipeline", fromlist=["catalog_token"]).catalog_token())
    res = run_reconstruction(load_catalog(), req, key=key)  # in-process for test speed
    save_result(res)
    r = client.post("/api/reconstruct", json=body).json()
    assert r["state"] == "done" and r["cached"]
    meta = client.get(f"/api/results/{key}/meta").json()
    assert meta["isosurface"]["n_structures"] == 2
    assert meta["coordinate_system"]["proj4"].startswith("+proj=lcc")
    assert client.get(f"/api/results/{key}/meshes").content[:4] == b"SAM1"
    assert client.get(f"/api/results/{key}/density").content[:4] == b"SAD1"
    for fmt in ("glb", "obj", "vtk", "vti", "npz", "json"):
        resp = client.get(f"/api/results/{key}/export", params={"format": fmt})
        assert resp.status_code == 200 and len(resp.content) > 100, fmt
    glb = client.get(f"/api/results/{key}/export", params={"format": "glb"}).content
    assert glb[:4] == b"glTF"
    import trimesh
    scene = trimesh.load(io.BytesIO(glb), file_type="glb")
    assert len(scene.geometry) >= 2


def test_job_process_runs_and_can_be_cancelled(client):
    body = {"algorithms": ["isosurface"], "resolution_km": 3.0, "kde": {"bandwidth_h_km": 7}}
    r = client.post("/api/reconstruct", json=body).json()
    key = r["job_id"]
    c = client.delete(f"/api/jobs/{key}").json()
    assert c["state"] == "cancelled"


def test_vti_header():
    g = make_grid(0, 10, 0, 10, -5, 0, 1.0)
    blob = formats.field_vti(g, {"density": np.zeros(g.shape)}, {"a": 1}).decode()
    assert 'type="ImageData"' in blob and f"0 {g.nx - 1}" in blob


def test_obj_export_counts():
    m = tube_mesh(np.column_stack([np.arange(5.0), np.zeros(5), -np.ones(5)]), np.ones(5))
    txt = formats.meshes_obj([m], {}).decode()
    assert txt.count("\nv ") == m.n_vertices and txt.count("\nf ") == m.n_faces
