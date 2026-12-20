import json

import numpy as np
import pandas as pd

from seismic_atlas.catalog.dedup import deduplicate
from seismic_atlas.catalog.quality import detect_depth_spikes, flag_fixed_depths
from seismic_atlas.catalog.schema import conform
from seismic_atlas.catalog.sources.afad import parse_afad
from seismic_atlas.catalog.sources.emsc import parse_emsc_text
from seismic_atlas.catalog.sources.usgs import parse_usgs_csv
from seismic_atlas.catalog.validate import validate
from seismic_atlas.catalog.completeness import b_value, mc_maxc
from seismic_atlas.catalog.decluster import gardner_knopoff


def test_parse_afad():
    recs = [{"eventID": "600001", "location": "Pazarcık (Kahramanmaraş)", "latitude": "37.288", "longitude": "37.043",
             "depth": "8.6", "type": "MW", "magnitude": "7.7", "date": "2023-02-06T01:17:32"}]
    df = parse_afad(recs)
    assert df.loc[0, "event_id"] == "afad:600001"
    assert df.loc[0, "time"] == pd.Timestamp("2023-02-06T01:17:32Z")
    assert df.loc[0, "depth_km"] == 8.6 and df.loc[0, "mag_type"] == "MW"


def test_parse_usgs_csv_marks_fixed_depth():
    text = ("time,latitude,longitude,depth,mag,magType,nst,gap,dmin,rms,net,id,updated,place,type,horizontalError,"
            "depthError,magError,magNst,status,locationSource,magSource\n"
            "2023-02-06T01:17:34.342Z,37.2256,37.0143,10,7.8,mww,,,,,us,us6000jllz,2023-01-01,Turkey,earthquake,5.5,0,,,reviewed,us,us\n"
            "2023-02-06T10:24:48.000Z,38.0,37.2,7.4,7.5,mww,,,,,us,us6000jlqa,2023-01-01,Turkey,earthquake,6.1,1.8,,,reviewed,us,us\n")
    df = parse_usgs_csv(text)
    assert list(df["depth_fixed"]) == [True, False]
    assert np.isnan(df.loc[0, "depth_uncertainty_km"]) and df.loc[1, "depth_uncertainty_km"] == 1.8
    assert df.loc[0, "horizontal_uncertainty_km"] == 5.5


def test_parse_emsc_text():
    text = ("#EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|"
            "MagAuthor|EventLocationName|EventType\n"
            "20230206_0000008|2023-02-06T01:17:35.0Z|37.17|37.08|10.0|EMSC|EMSC-RTS|EMSC|1|mw|7.8|EMSC|CENTRAL TURKEY|ke\n")
    df = parse_emsc_text(text)
    assert df.loc[0, "event_id"] == "emsc:20230206_0000008" and df.loc[0, "magnitude"] == 7.8


def _frame(rows):
    return conform(pd.DataFrame(rows))


def test_validate_rejects_and_counts():
    df = _frame([
        {"event_id": "a", "time": "2020-01-01", "latitude": 39, "longitude": 35, "depth_km": 10, "magnitude": 3},
        {"event_id": "b", "time": "2020-01-01", "latitude": 10, "longitude": 35, "depth_km": 10, "magnitude": 3},
        {"event_id": "c", "time": "2020-01-01", "latitude": 39, "longitude": 35, "depth_km": 900, "magnitude": 3},
        {"event_id": "d", "time": None, "latitude": 39, "longitude": 35, "depth_km": 10, "magnitude": 3},
    ])
    ok, rep = validate(df)
    assert list(ok["event_id"]) == ["a"]
    assert rep["outside_region"] == 1 and rep["implausible_depth"] == 1 and rep["missing_time"] == 1


def test_depth_spike_detection_finds_default_depth():
    rng = np.random.default_rng(1)
    natural = rng.gamma(4, 3, 20000)
    fixed = 7.0 + rng.normal(0, 0.01, 6000)
    spikes = detect_depth_spikes(np.concatenate([natural, fixed]))
    assert any(abs(s["depth_km"] - 7.0) < 0.02 for s in spikes)
    assert all(abs(s["depth_km"] - 7.0) < 0.2 for s in spikes)  # no false spikes in the gamma background


def test_flag_fixed_depths_marks_only_spike():
    rng = np.random.default_rng(2)
    d = np.concatenate([rng.gamma(4, 3, 5000), np.full(2000, 10.0)])
    df = _frame({"event_id": [str(i) for i in range(len(d))], "time": "2020-01-01", "latitude": 39.0,
                 "longitude": 35.0, "depth_km": d, "magnitude": 2.0, "source": "emsc"})
    out, rep = flag_fixed_depths(df)
    assert out["depth_fixed"].sum() >= 2000
    assert out.loc[out["depth_km"] == 10.0, "depth_fixed"].all()
    assert out["depth_fixed"].sum() < 2200


def test_dedup_prefers_regional_source():
    df = _frame([
        {"event_id": "usgs:1", "time": "2023-02-06T01:17:34Z", "latitude": 37.22, "longitude": 37.01, "depth_km": 10,
         "magnitude": 7.8, "source": "usgs"},
        {"event_id": "afad:1", "time": "2023-02-06T01:17:32Z", "latitude": 37.288, "longitude": 37.043, "depth_km": 8.6,
         "magnitude": 7.7, "source": "afad"},
        {"event_id": "usgs:2", "time": "2023-02-06T05:00:00Z", "latitude": 37.22, "longitude": 37.01, "depth_km": 10,
         "magnitude": 4.0, "source": "usgs"},
    ])
    out, rep = deduplicate(df)
    assert set(out["event_id"]) == {"afad:1", "usgs:2"} and rep["removed"] == 1


def test_completeness_and_b_value_recover_synthetic_gr():
    rng = np.random.default_rng(3)
    b_true, mc = 1.0, 2.0
    m = mc - 0.05 + rng.exponential(np.log10(np.e) / b_true, 20000)
    m = np.round(m, 1)
    b, sb, n = b_value(m, mc)
    assert abs(b - b_true) < 0.05
    assert abs(mc_maxc(np.concatenate([m, rng.uniform(0.5, 1.9, 500)])) - 2.2) < 0.15


def test_gardner_knopoff_removes_aftershocks():
    t = np.array([0.0, 0.5, 1.0, 2.0, 500.0])
    x = np.array([0.0, 3.0, -4.0, 5.0, 0.0])
    y = np.zeros(5)
    m = np.array([6.0, 3.0, 3.5, 2.5, 4.0])
    keep = gardner_knopoff(t, x, y, m)
    assert keep.tolist() == [True, False, False, False, True]
