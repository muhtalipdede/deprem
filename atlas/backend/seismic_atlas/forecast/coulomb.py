"""Coulomb failure stress change (ΔCFS) from simplified rupture models.

Elastic half-space dislocations after Okada (1992), evaluated with pyrocko's okada_ext.
Coordinates: TR-LCC x (east) / y (north) in km; internally north-east-down in metres.
ΔCFS = Δτ + μ' Δσn on a receiver plane (strike, dip, rake); Δσn > 0 is unclamping.
Defaults: shear modulus 30 GPa, λ = 30 GPa (Poisson 0.25), effective friction μ' = 0.4.
These are standard modelling choices (e.g. King, Stein & Lin 1994), not measurements.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

MU = 30e9
LAMBDA = 30e9
FRICTION = 0.4
BAR = 1e5


@dataclass
class Patch:
    x_km: float          # top-edge centre, TR-LCC east
    y_km: float          # top-edge centre, TR-LCC north
    top_km: float        # depth of the top edge
    strike: float        # deg clockwise from grid north; dips to the right
    dip: float
    length_km: float
    width_km: float      # down-dip
    rake: float
    slip_m: float = 0.0
    fault_id: str | None = None

    @property
    def area_m2(self):
        return self.length_km * self.width_km * 1e6


def frame(strike, dip):
    """Unit vectors in NED: along strike, down dip, and the normal pointing into the hanging wall."""
    st, dp = np.radians(strike), np.radians(dip)
    s = np.stack([np.cos(st), np.sin(st), np.zeros_like(st)], -1)
    d = np.stack([-np.sin(st) * np.cos(dp), np.cos(st) * np.cos(dp), np.sin(dp)], -1)
    n = np.cross(d, s)  # points up/out of the footwall, into the hanging wall
    return s, d, n


def _okada_stress(patches: list[Patch], rec_ned_m: np.ndarray) -> np.ndarray:
    from pyrocko.modelling import okada_ext
    src = np.array([[p.y_km * 1e3, p.x_km * 1e3, max(p.top_km, 0.0) * 1e3, p.strike, p.dip,
                     -p.length_km * 1e3 / 2, p.length_km * 1e3 / 2, -p.width_km * 1e3, 0.0] for p in patches])
    disl = np.array([[np.cos(np.radians(p.rake)) * p.slip_m, np.sin(np.radians(p.rake)) * p.slip_m, 0.0] for p in patches])
    res = okada_ext.okada(src, disl, np.ascontiguousarray(rec_ned_m, dtype=float), LAMBDA, MU, nthreads=0, rotate_sdn=0, stack_sources=1)
    g = res[:, 3:].reshape(-1, 3, 3)  # du_i/dx_j
    eps = 0.5 * (g + np.transpose(g, (0, 2, 1)))
    tr = np.trace(eps, axis1=1, axis2=2)
    return LAMBDA * tr[:, None, None] * np.eye(3)[None] + 2 * MU * eps  # Pa, NED


def dcfs(patches: list[Patch], x_km, y_km, depth_km, strike, dip, rake, friction=FRICTION, chunk=20000) -> np.ndarray:
    """ΔCFS in bar at receivers (arrays broadcast together) for receiver planes (strike, dip, rake)."""
    x, y, z, st, dp, rk = np.broadcast_arrays(*(np.asarray(v, float) for v in (x_km, y_km, depth_km, strike, dip, rake)))
    x, y, z, st, dp, rk = (a.ravel() for a in (x, y, z, st, dp, rk))
    out = np.empty(len(x))
    s_, d_, n_ = frame(st, dp)
    r = np.radians(rk)
    slip_dir = np.cos(r)[:, None] * s_ - np.sin(r)[:, None] * d_  # hanging-wall motion; rake 90 = up-dip (reverse)
    for i in range(0, len(x), chunk):
        sl = slice(i, i + chunk)
        rec = np.column_stack([y[sl] * 1e3, x[sl] * 1e3, np.maximum(z[sl], 0.05) * 1e3])
        sig = _okada_stress(patches, rec)
        t = np.einsum("kij,kj->ki", sig, n_[sl])
        out[sl] = (np.einsum("ki,ki->k", t, slip_dir[sl]) + friction * np.einsum("ki,ki->k", t, n_[sl])) / BAR
    return out


def moment_nm(mw: float) -> float:
    return 10 ** (1.5 * mw + 9.1)


def scale_slip(patches: list[Patch], m0_nm: float) -> float:
    a = sum(p.area_m2 for p in patches)
    slip = m0_nm / (MU * a)
    for p in patches:
        p.slip_m = slip
    return slip
