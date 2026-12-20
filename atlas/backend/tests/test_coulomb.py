"""Sign checks of the Okada-based ΔCFS against textbook lobe patterns (King, Stein & Lin 1994)."""
import numpy as np
import pytest

pytest.importorskip("pyrocko")
from seismic_atlas.forecast.coulomb import Patch, dcfs  # noqa: E402


def _ss():
    # vertical right-lateral fault striking north, centred on the origin, 40 km long, 0-15 km, 2 m slip
    return [Patch(0, 0, 0, 0, 90, 40, 15, 180, 2.0)]


def test_strike_slip_tips_loaded_sides_relaxed():
    p = _ss()
    tips = dcfs(p, [0, 0], [30, -30], 8, 0, 90, 180)
    sides = dcfs(p, [8, -8], [0, 0], 8, 0, 90, 180)
    assert (tips > 0.1).all()
    assert (sides < -0.1).all()


def test_stress_decays_with_distance():
    p = _ss()
    near, far = dcfs(p, [0, 0], [25, 200], 8, 0, 90, 180)
    assert abs(far) < 0.05 * abs(near)
