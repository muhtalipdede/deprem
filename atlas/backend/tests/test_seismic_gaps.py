"""Synthetic checks of the seismic-gap indicator."""
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from seismic_atlas.forecast.seismic_gaps import seismic_gaps, srl_km
from seismic_atlas.geo.projection import to_lonlat


def test_gap_resets_near_rupture_and_is_lower_bound_elsewhere():
    fault = {"id": "F1", "name": "test", "slip_type": "Dextral", "net_slip_rate_mm_yr": 20.0,
             "lines": [[[-300.0, 0.0], [300.0, 0.0]]]}
    lon, lat = to_lonlat(np.array([0.0]), np.array([5.0]))
    usgs = pd.DataFrame({"time": pd.to_datetime(["2000-06-01T00:00:00Z"], utc=True), "latitude": lat, "longitude": lon,
                         "depth": [10.0], "mag": [7.0], "magType": ["mww"], "place": ["x"], "id": ["e1"]})
    g = seismic_gaps([fault], usgs, ref_date=datetime(2026, 1, 1, tzinfo=timezone.utc))
    f = g["faults"][0]
    x = np.array(f["xy"])[:, 0]
    last = np.array(f["last_event"])
    half = srl_km(7.0) / 2
    assert (last[np.abs(x) < half - 1] == 0).all()
    assert (last[np.abs(x) > half + 15] == -1).all()  # no event since 1900 -> lower bound
    i0 = int(np.argmin(np.abs(x)))
    assert abs(f["elapsed_yr"][i0] - 25.6) < 0.3
    assert abs(f["deficit_m"][i0] - 0.02 * f["elapsed_yr"][i0]) < 1e-2
    assert abs(f["deficit_m"][0] - 0.02 * 126) < 0.05
