"""Checks of the one-year forecast machinery."""
import numpy as np

from seismic_atlas.forecast.oneyear import Grid, omori_integral, poisson_ll


def test_omori_integral_matches_numeric():
    t = np.linspace(10, 375, 200001)
    num = np.trapezoid((t + 0.05) ** -1.08, t)
    assert abs(omori_integral(10, 375) - num) < 1e-4


def test_poisson_ll_prefers_rate_where_events_are():
    g = Grid()
    obs = np.zeros((g.ny, g.nx)); i, j = np.argwhere(g.mask)[100]; obs[i, j] = 3
    flat = np.where(g.mask, 3.0 / g.mask.sum(), 0)
    peaked = flat * 0.5; peaked[i, j] += 1.5
    assert poisson_ll(peaked, obs) > poisson_ll(flat, obs)


def test_grid_covers_turkiye():
    g = Grid()
    _, _, ok = g.index(*[np.array([v]) for v in (0.0, 0.0)])
    assert ok[0] and g.mask.sum() > 5000
