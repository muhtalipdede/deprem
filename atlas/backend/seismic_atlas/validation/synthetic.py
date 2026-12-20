"""Synthetic test geometries for verifying reconstruction algorithms.

SYNTHETIC DATA ONLY. These generators exist to test whether the
reconstruction recovers known geometry. They are never mixed into the real
catalog, never written to the catalog store and never served as observations.
"""
from __future__ import annotations

import numpy as np

from ..recon.kde import EventSet

SYNTHETIC_TAG = "SYNTHETIC — not an observation"


def _wrap(xyz: np.ndarray, rng: np.random.Generator) -> EventSet:
    n = len(xyz)
    return EventSet(xyz=xyz, magnitude=rng.uniform(1.5, 3.5, n), t_days=np.sort(rng.uniform(0, 3650, n)),
                    h_unc=np.full(n, np.nan), v_unc=np.full(n, np.nan), depth_fixed=np.zeros(n, bool),
                    ids=np.array([f"synthetic:{i}" for i in range(n)]), extra={"tag": SYNTHETIC_TAG})


def helix_tube(n=3000, radius=20.0, pitch=15.0, turns=1.5, scatter=1.0, seed=0):
    rng = np.random.default_rng(seed)
    t = rng.uniform(0, 2 * np.pi * turns, n)
    xyz = np.column_stack([radius * np.cos(t), radius * np.sin(t), -5 - pitch * t / (2 * np.pi)])
    return _wrap(xyz + rng.normal(0, scatter, (n, 3)), rng), {"radius": radius, "pitch": pitch, "turns": turns}


def dipping_plane(n=3000, strike=60.0, dip=55.0, length=60.0, width=20.0, scatter=0.8, seed=0):
    rng = np.random.default_rng(seed)
    s, d = np.radians(strike), np.radians(dip)
    sv = np.array([np.sin(s), np.cos(s), 0.0])
    dd = s + np.pi / 2
    dv = np.array([np.cos(d) * np.sin(dd), np.cos(d) * np.cos(dd), -np.sin(d)])
    u = rng.uniform(-length / 2, length / 2, n)
    w = rng.uniform(0, width, n)
    normal = np.cross(sv, dv)
    xyz = np.array([0, 0, -2.0]) + u[:, None] * sv + w[:, None] * dv + rng.normal(0, scatter, n)[:, None] * normal
    return _wrap(xyz, rng), {"strike": strike, "dip": dip}


def separated_blobs(n=1500, gap=40.0, sigma=4.0, seed=0):
    """Two compact clusters separated by an empty gap (centre distance = gap)."""
    rng = np.random.default_rng(seed)
    a = rng.normal(0, sigma, (n, 3)) + np.array([-gap / 2, 0, -10])
    b = rng.normal(0, sigma, (n, 3)) + np.array([gap / 2, 0, -10])
    return _wrap(np.vstack([a, b]), rng), {"gap": gap, "sigma": sigma}


def y_branch(n=3000, arm=40.0, scatter=1.0, seed=0):
    """Three linear arms meeting at a junction (branching structure)."""
    rng = np.random.default_rng(seed)
    dirs = np.array([[1, 0, -0.2], [-0.5, 0.87, -0.2], [-0.5, -0.87, -0.2]])
    dirs /= np.linalg.norm(dirs, axis=1, keepdims=True)
    k = rng.integers(0, 3, n)
    t = rng.uniform(0, arm, n)
    xyz = np.array([0, 0, -8.0]) + dirs[k] * t[:, None] + rng.normal(0, scatter, (n, 3))
    return _wrap(xyz, rng), {"arm": arm}
