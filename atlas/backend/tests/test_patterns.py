"""Checks of the pattern analyses on synthetic data."""
import numpy as np

from seismic_atlas.catalog.decluster import gardner_knopoff
from seismic_atlas.patterns.analysis import _omori_mle, after_only_background


def test_after_only_background_keeps_pre_mainshock_events():
    # background events in the 200 days before an M6.5 (the one at x=0 is next to it), then aftershocks
    t = np.r_[np.linspace(0, 190, 20), 200.0, np.linspace(200.5, 230, 30)]
    x = np.zeros_like(t); y = np.zeros_like(t)
    x[:20] = np.arange(20) * 30.0  # background spread along a 600 km fault, beyond each other's windows
    m = np.r_[np.full(20, 3.0), 6.5, np.full(30, 3.0)]
    gk = gardner_knopoff(t, x, y, m)
    ao = after_only_background(t, x, y, m)
    assert not gk[0]         # classic GK deletes the pre-mainshock months (the quiescence artefact)
    assert ao[:20].all()               # after-only keeps them
    assert not ao[21:].any() and ao[20]


def test_omori_mle_recovers_p():
    rng = np.random.default_rng(0)
    p, c, T1, T2 = 1.1, 0.1, 0.05, 365.0
    # inverse-CDF sampling of K/(t+c)^p on [T1, T2]
    a, b = (T1 + c) ** (1 - p), (T2 + c) ** (1 - p)
    u = rng.uniform(size=4000)
    tt = (a + u * (b - a)) ** (1 / (1 - p)) - c
    p_hat, _ = _omori_mle(np.sort(tt), T1, T2)
    assert abs(p_hat - p) < 0.06
