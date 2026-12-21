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


def test_small_aftershocks_inform_quiet_sequences():
    prm = {"mc": 4.0, "b": 1.17, "p": 1.1, "c": 0.15, "alpha0": 0.27, "beta0": 13.4,
           "b_low": 0.88, "mc_low": 3.0, "w_low": 0.5}
    # Van-like: M5.7, no M>=4 but eight M3s in 1.6 days
    tt = np.array([0.03, 0.09, 0.34, 0.44, 0.94, 1.07, 1.61, 1.62])
    mm = np.array([3.6, 3.2, 3.0, 3.5, 3.0, 3.2, 3.3, 3.2])
    p_low = A.prob_at_least_one(*A.posterior(prm, 5.7, tt, mm, 1.625), prm, 5.7, 5.0, 1.625, 8.625)
    p_m4 = A.prob_at_least_one(*A.posterior(prm, 5.7, tt, mm, 1.625, use_low=False), prm, 5.7, 5.0, 1.625, 8.625)
    p_none = A.prob_at_least_one(*A.posterior(prm, 5.7, np.array([]), np.array([]), 1.625), prm, 5.7, 5.0, 1.625, 8.625)
    assert p_none < p_m4 < p_low
    # an M>=4 aftershock counts in both versions; without b_low the update is the M>=4 one
    prm4 = {k: v for k, v in prm.items() if k != "b_low"}
    assert A.posterior(prm4, 5.7, tt, mm, 1.625) == A.posterior(prm, 5.7, tt, mm, 1.625, use_low=False)


def test_overload_flag():
    df = _synthetic(n_seq=8)
    big = pd.DataFrame([("big", pd.Timestamp("1995-06-01", tz="UTC"), 37.0, 27.0, 7.0)],
                       columns=["event_id", "time", "latitude", "longitude", "magnitude"])
    seqs = {s["id"]: s for s in A.find_sequences(pd.concat([df, big]), mmin=5.0)}
    assert seqs["big"]["overload"]
    assert seqs["m1"]["overload"]  # 200 days later, within 300 km
    assert not seqs["m0"]["overload"]  # before it
