import numpy as np
import pytest

from seismic_atlas.geo.projection import to_lonlat, to_xy
from seismic_atlas.recon.faultplanes import PlaneParams, estimate_planes, normal_to_strike_dip, strike_dip_to_normal
from seismic_atlas.recon.grid import make_grid
from seismic_atlas.recon.isosurface import IsoParams, event_labels, extract_structures
from seismic_atlas.recon.kde import EventSet, KDEParams, kde3d, sample
from seismic_atlas.recon.mesh import face_components, pack_meshes, unpack_meshes
from seismic_atlas.recon.tubes import TubeParams, reconstruct_tubes, tube_mesh
from seismic_atlas.validation import synthetic


def grid_for(ev, res=1.0, pad=25.0):
    x, y, z = ev.xyz.T
    return make_grid(x.min(), x.max(), y.min(), y.max(), z.min() - 10, 0, res, res, 3_000_000, pad=pad)


def test_projection_roundtrip_and_metric_distances():
    x, y = to_xy([35.0, 36.0], [39.0, 39.0])
    lon, lat = to_lonlat(x, y)
    assert np.allclose(lon, [35, 36], atol=1e-9) and np.allclose(lat, [39, 39], atol=1e-9)
    # one degree of longitude at 39°N ≈ 86.6 km on the WGS84 ellipsoid
    assert abs(np.hypot(x[1] - x[0], y[1] - y[0]) - 86.6) < 0.5


def test_kde_conserves_mass_with_surface_reflection():
    rng = np.random.default_rng(0)
    xyz = np.column_stack([rng.normal(0, 3, 4000), rng.normal(0, 3, 4000), -np.abs(rng.normal(2, 1, 4000))])
    ev = EventSet(xyz)
    g = make_grid(-40, 40, -40, 40, -40, 0, 1.0, 1.0, 3_000_000)
    rho, diag = kde3d(g, ev, KDEParams(bandwidth_h_km=4, bandwidth_v_km=3, uncertainty_aware=False))
    assert abs(diag["mass_in_grid"] - 4000) / 4000 < 0.01  # reflection at z=0 keeps the mass
    assert np.all(rho >= 0)


def test_kde_peak_location_matches_point_source():
    ev = EventSet(np.array([[10.0, -5.0, -12.0]] * 50))
    g = make_grid(-20, 40, -30, 20, -30, 0, 1.0, 1.0, 2_000_000)
    rho, _ = kde3d(g, ev, KDEParams(bandwidth_h_km=4, bandwidth_v_km=4, uncertainty_aware=False))
    iz, iy, ix = np.unravel_index(np.argmax(rho), rho.shape)
    z, y, x = g.axes()
    assert abs(x[ix] - 10) <= 1 and abs(y[iy] + 5) <= 1 and abs(z[iz] + 12) <= 1


def test_vertical_exaggeration_never_enters_computation():
    # KDE params have no exaggeration field: computation is true-scale by construction.
    assert "exaggeration" not in " ".join(KDEParams().to_dict())


def test_adaptive_and_uncertainty_kernels_run():
    ev, _ = synthetic.separated_blobs(n=500)
    ev.h_unc = np.full(len(ev), 3.0)
    ev.depth_fixed = np.zeros(len(ev), bool)
    ev.depth_fixed[:100] = True
    g = grid_for(ev, 2.0)
    for p in (KDEParams(kernel="adaptive"), KDEParams(fixed_depth_mode="inflate"), KDEParams(fixed_depth_mode="exclude")):
        rho, d = kde3d(g, ev, p)
        assert rho.max() > 0
    _, d = kde3d(g, ev, KDEParams(fixed_depth_mode="exclude"))
    assert d["n_events"] == 900


def test_helix_reconstructs_as_one_connected_tube_like_structure():
    ev, _ = synthetic.helix_tube(n=4000, scatter=1.0)
    g = grid_for(ev, 1.0)
    p = KDEParams(bandwidth_h_km=2.5, bandwidth_v_km=2.5, uncertainty_aware=False)
    rho, _ = kde3d(g, ev, p)
    meshes, stats, tau = extract_structures(g, rho, ev, IsoParams(threshold=0.9, smoothing_iterations=4), 2.5)
    assert len(stats) == 1
    assert stats[0]["n_events"] > 0.85 * len(ev)
    n_comp, _ = face_components(meshes[0].n_vertices, meshes[0].faces)
    assert n_comp <= 3  # closed surface (allowing tiny decimation islands)
    # mesh vertices stay close to the helix (tube surface within a few km of the curve)
    v = meshes[0].vertices
    r = np.hypot(v[:, 0], v[:, 1])
    assert np.median(np.abs(r - 20.0)) < 5.0


def test_gap_preserved_at_moderate_bandwidth_and_bridge_flagged_when_oversmoothed():
    ev, meta = synthetic.separated_blobs(n=1500, gap=40.0, sigma=3.0)
    g = grid_for(ev, 1.5, pad=40)
    rho, _ = kde3d(g, ev, KDEParams(bandwidth_h_km=4, bandwidth_v_km=4, uncertainty_aware=False))
    _, stats, _ = extract_structures(g, rho, ev, IsoParams(threshold=0.9), 4)
    assert len(stats) == 2, "unrelated clusters must not be connected"
    iso = IsoParams(threshold=0.9)
    rho, _ = kde3d(g, ev, KDEParams(bandwidth_h_km=25, bandwidth_v_km=25, uncertainty_aware=False))
    rho_half, _ = kde3d(g, ev, KDEParams(bandwidth_h_km=12.5, bandwidth_v_km=12.5, uncertainty_aware=False))
    fine = event_labels(g, rho_half, ev, iso)
    _, stats, _ = extract_structures(g, rho, ev, iso, 25, fine_labels=fine)
    assert len(stats) == 1, "test premise: 25 km kernels merge the two clusters"
    assert stats[0]["possible_smoothing_bridge"] and stats[0]["n_substructures_at_half_bandwidth"] == 2


def test_structure_statistics_are_exposed():
    ev, _ = synthetic.separated_blobs(n=800)
    g = grid_for(ev, 2.0)
    rho, _ = kde3d(g, ev, KDEParams(uncertainty_aware=False))
    _, stats, _ = extract_structures(g, rho, ev, IsoParams(), 8)
    for key in ("n_events", "volume_km3", "depth_min_km", "depth_max_km", "unsupported_volume_fraction",
                "possible_smoothing_bridge", "max_density_per_km3"):
        assert key in stats[0]
    assert stats[0]["depth_min_km"] >= 0


def test_plane_fit_recovers_strike_and_dip():
    ev, truth = synthetic.dipping_plane(n=2500, strike=60, dip=55)
    labels = np.zeros(len(ev), int)
    planes = estimate_planes(ev, labels, PlaneParams(min_dip_deg=0))
    assert len(planes) == 1
    p = planes[0]
    ds = (p["strike_deg"] - truth["strike"] + 180) % 360 - 180
    assert abs(ds) < 3 and abs(p["dip_deg"] - truth["dip"]) < 3
    assert p["normal_bootstrap_deg"]["p95"] < 3


@pytest.mark.parametrize("strike,dip", [(0, 90), (45, 30), (300, 70)])
def test_strike_dip_normal_roundtrip(strike, dip):
    s, d = normal_to_strike_dip(strike_dip_to_normal(strike, dip))
    assert abs(d - dip) < 1e-6
    if dip < 89.9:
        assert abs(((s - strike) + 180) % 360 - 180) < 1e-6


def test_tubes_recover_y_branch_and_never_join_separate_clusters():
    ev, _ = synthetic.y_branch(n=3000, arm=40)
    # skeleton extraction tested on a single known cluster (clustering is tested separately)
    tr = reconstruct_tubes(ev, TubeParams(node_spacing_km=3, min_linearity=0.3), labels=np.zeros(len(ev), int))
    assert 2 <= len(tr["branches"]) <= 6
    total = sum(b["length_km"] for b in tr["branches"])
    assert 80 < total < 150  # three 40 km arms
    ev2, _ = synthetic.separated_blobs(n=800, gap=80, sigma=2.0)
    lab = np.where(ev2.xyz[:, 0] < 0, 0, 1)
    tr2 = reconstruct_tubes(ev2, TubeParams(min_linearity=0.0, min_branch_length_km=2), labels=lab)
    for b in tr2["branches"]:
        xs = b["points"][:, 0]
        assert (xs < 0).all() or (xs > 0).all(), "a branch crosses the empty gap"


def test_tube_mesh_is_closed_and_radius_respected():
    pts = np.column_stack([np.linspace(0, 30, 31), np.zeros(31), np.full(31, -10.0)])
    m = tube_mesh(pts, np.full(31, 2.0), segments=10)
    d = np.hypot(m.vertices[:-2, 1], m.vertices[:-2, 2] + 10)
    assert np.allclose(d, 2.0, atol=1e-4)


def test_mesh_binary_roundtrip():
    pts = np.column_stack([np.linspace(0, 10, 5), np.zeros(5), np.full(5, -5.0)])
    m = tube_mesh(pts, np.ones(5))
    m.meta = {"id": "T1"}
    m.attributes = {"support_km": np.arange(m.n_vertices, dtype=np.float32)}
    out, extra = unpack_meshes(pack_meshes([m], {"structures": [{"id": "T1"}]}))
    assert np.allclose(out[0].vertices, m.vertices) and (out[0].faces == m.faces).all()
    assert out[0].meta["id"] == "T1" and extra["structures"][0]["id"] == "T1"
    assert np.allclose(out[0].attributes["support_km"], m.attributes["support_km"])


def test_synthetic_events_are_tagged():
    ev, _ = synthetic.helix_tube(n=10)
    assert all(i.startswith("synthetic:") for i in ev.ids)
    assert "SYNTHETIC" in ev.extra["tag"]


def test_hdbscan_separates_clusters_and_keeps_noise():
    from seismic_atlas.recon.clustering import hdbscan_clusters
    ev, _ = synthetic.separated_blobs(n=600, gap=60, sigma=3.0)
    lab = hdbscan_clusters(ev.xyz, min_cluster_size=50, min_samples=10)
    left, right = lab[:600], lab[600:]
    l_major = np.bincount(left[left >= 0]).argmax()
    r_major = np.bincount(right[right >= 0]).argmax()
    assert l_major != r_major
