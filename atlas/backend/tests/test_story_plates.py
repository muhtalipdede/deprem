import numpy as np
import pandas as pd

from seismic_atlas.geo.plates import plate_omegas, pole_lonlat, velocity_en
from seismic_atlas.story.sequences import SequenceSpec, extract_sequence, wells_coppersmith


def test_anatolia_moves_west_about_20_mm_per_year():
    ve, vn = velocity_en(plate_omegas()["AT"], np.array([32.85]), np.array([39.93]))  # Ankara
    assert -28 < ve[0] < -17 and abs(vn[0]) < 8


def test_arabia_moves_north_relative_to_eurasia():
    ve, vn = velocity_en(plate_omegas()["AR"], np.array([40.7]), np.array([37.3]))
    assert 12 < vn[0] < 25 and abs(ve[0]) < 8
    p = pole_lonlat(plate_omegas()["AR"])
    assert 20 < p["lat"] < 35 and 0.3 < p["deg_per_myr"] < 0.5


def test_wells_coppersmith_scaling():
    assert 100 < wells_coppersmith(7.7)["length_km"] < 160
    assert wells_coppersmith(6.0)["length_km"] < wells_coppersmith(7.0)["length_km"]


def test_sequence_mainshock_is_largest_catalogued_event():
    rng = np.random.default_rng(1)
    t0 = pd.Timestamp("2020-01-24 17:55", tz="UTC")
    n = 400
    df = pd.DataFrame({
        "event_id": [f"e{i}" for i in range(n + 1)],
        "time": list(t0 + pd.to_timedelta(rng.uniform(-200, 300, n), unit="D")) + [t0],
        "latitude": list(38.36 + rng.normal(0, 0.05, n)) + [38.36],
        "longitude": list(39.06 + rng.normal(0, 0.15, n)) + [39.06],
        "depth_km": list(rng.uniform(2, 20, n)) + [8.0],
        "magnitude": list(rng.uniform(1, 4.5, n)) + [6.8],
        "depth_fixed": [False] * (n + 1), "source": ["afad-legacy"] * (n + 1), "region_name": [None] * (n + 1),
    })
    meta, ev = extract_sequence(df, SequenceSpec("t", "t", "t", "2020-01-24", 39.1, 38.4))
    assert meta["mainshock"]["magnitude"] == 6.8
    assert meta["n_before"] + meta["n_after"] + 1 == meta["n_events"]
    assert (np.diff(ev["dt_s"].to_numpy()) >= 0).all()
