import numpy as np
import pandas as pd

from seismic_atlas.forecast import aftershock as A


def _synthetic(n_seq=60, p=1.1, c=0.1, a=-1.7, b=1.0, mc=4.0, seed=3):
    rng = np.random.default_rng(seed)
    rows, eid = [], 0
    t0 = pd.Timestamp("1995-01-01", tz="UTC")
    for i in range(n_seq):
        mm = 5.0 + rng.exponential(0.6)
        lat, lon = 37 + (i % 6) * 0.8, 27 + (i // 6) * 1.6
        tm = t0 + pd.Timedelta(days=200 * i)
        rows.append((f"m{i}", tm, lat, lon, mm)); eid += 1
        k = 10 ** (a + rng.normal(0, 0.3))
        n = rng.poisson(k * 10 ** (b * (mm - mc)) * A.omori_int(0.0, 30.0, p, c))
        # sample Omori times by inverse CDF on [0, 30]
        u = rng.random(n)
        lo, hi = (c) ** (1 - p), (30 + c) ** (1 - p)
        tt = (lo + u * (hi - lo)) ** (1 / (1 - p)) - c
        mags = mc + rng.exponential(1 / (b * np.log(10)), n)
        mags = np.minimum(mags, mm - 0.1)
        for t, m in zip(tt, mags):
            rows.append((f"a{eid}", tm + pd.Timedelta(days=float(t)), lat + rng.normal(0, 0.05), lon + rng.normal(0, 0.05), m)); eid += 1
    return pd.DataFrame(rows, columns=["event_id", "time", "latitude", "longitude", "magnitude"])


def test_fit_recovers_omori_and_calibrates():
    df = _synthetic()
    seqs = A.find_sequences(df, mmin=5.0, mc=4.0)
    assert len(seqs) == 60
    prm = A.fit_generic(seqs, b=1.0, mc=4.0)
    assert abs(prm["p"] - 1.1) < 0.15
    assert abs(prm["a_mean"] - (-1.7)) < 0.3
    res = A.pseudo_prospective(seqs, b=1.0, mc=4.0, targets=(4.0,), starts=(1.0,))
    g = res["groups"][0]
    # calibrated: expected number of sequences with an event close to the observed one
    assert abs(g["p_bayes"]["expected"] - g["observed"]) < 0.3 * g["n"]


def test_probability_monotone_and_update():
    prm = {"mc": 4.0, "b": 1.0, "p": 1.1, "c": 0.1, "alpha0": 0.5, "beta0": 20.0}
    p6 = A.prob_at_least_one(0.5, 20.0, prm, 6.0, 5.0, 1, 8)
    p7 = A.prob_at_least_one(0.5, 20.0, prm, 7.0, 5.0, 1, 8)
    assert 0 < p6 < p7 < 1
    # many observed aftershocks raise the posterior productivity, none lowers it
    busy = A.posterior(prm, 6.0, np.linspace(0.2, 1.0, 40), np.full(40, 4.2), 1.0)
    quiet = A.posterior(prm, 6.0, np.array([]), np.array([]), 1.0)
    assert busy[0] / busy[1] > prm["alpha0"] / prm["beta0"] > quiet[0] / quiet[1]
