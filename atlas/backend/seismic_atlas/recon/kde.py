"""Method A — three-dimensional Gaussian kernel density estimation.

ρ(p) = Σᵢ wᵢ K(p − pᵢ, Hᵢ),   K = N(0, Hᵢ),   Hᵢ = diag(hₓ², hᵧ², h_z²)ᵢ

Implementation: events are deposited onto the grid with trilinear
(cloud-in-cell) weights, then convolved with a separable Gaussian. For
event-dependent bandwidths (adaptive / uncertainty-aware kernels) events are
grouped into narrow log-spaced bandwidth classes, each class is convolved with
its own kernel and the results are summed — an exact KDE up to the class
quantisation (≤ 5 % in bandwidth) and the grid discretisation.

The free surface z = 0 is handled by reflecting kernel mass back into the
half-space (Schuster-type boundary correction); lateral and bottom grid
boundaries are open. The output is in events per km³ (with uniform weights the integral equals the
number of events inside the grid). Vertical exaggeration never enters here.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from .grid import Grid

H_MIN, H_MAX = 2.0, 40.0


@dataclass
class KDEParams:
    bandwidth_h_km: float = 8.0        # horizontal kernel σ
    bandwidth_v_km: float = 4.0        # vertical kernel σ
    kernel: str = "anisotropic"        # isotropic | anisotropic | adaptive
    uncertainty_aware: bool = True     # add location uncertainty in quadrature
    fixed_depth_mode: str = "inflate"  # include | inflate | exclude
    fixed_depth_sigma_km: float = 8.0  # vertical σ for fixed-depth solutions in "inflate" mode
    default_h_uncertainty_km: float = 0.0  # used when the source gives none (0 = do not invent)
    weighting: str = "uniform"         # uniform | magnitude | temporal
    magnitude_beta: float = 0.5        # w ∝ 10^(β (M − M̄)) for magnitude weighting
    temporal_tau_days: float = 365.0   # w ∝ exp(−(t_end − t)/τ) for temporal weighting
    adaptive_alpha: float = 0.5        # Abramson sensitivity
    class_step: float = 0.05           # log-bandwidth class width

    def to_dict(self) -> dict:
        return asdict(self)

    def validate(self) -> "KDEParams":
        self.bandwidth_h_km = float(np.clip(self.bandwidth_h_km, H_MIN, H_MAX))
        self.bandwidth_v_km = float(np.clip(self.bandwidth_v_km, 1.0, H_MAX))
        if self.kernel == "isotropic":
            self.bandwidth_v_km = self.bandwidth_h_km
        assert self.kernel in ("isotropic", "anisotropic", "adaptive")
        assert self.fixed_depth_mode in ("include", "inflate", "exclude")
        assert self.weighting in ("uniform", "magnitude", "temporal")
        return self


@dataclass
class EventSet:
    xyz: np.ndarray                      # (N,3) km, z = -depth
    magnitude: np.ndarray | None = None
    t_days: np.ndarray | None = None     # days since epoch
    h_unc: np.ndarray | None = None      # horizontal uncertainty (σ, km) or NaN
    v_unc: np.ndarray | None = None      # depth uncertainty (σ, km) or NaN
    depth_fixed: np.ndarray | None = None
    ids: np.ndarray | None = None
    extra: dict = field(default_factory=dict)

    def __len__(self) -> int:
        return len(self.xyz)

    def subset(self, mask: np.ndarray) -> "EventSet":
        def s(a):
            return None if a is None else a[mask]
        return EventSet(self.xyz[mask], s(self.magnitude), s(self.t_days), s(self.h_unc), s(self.v_unc),
                        s(self.depth_fixed), s(self.ids))


def deposit(grid: Grid, xyz: np.ndarray, w: np.ndarray) -> np.ndarray:
    """Cloud-in-cell deposition of weights onto the grid (mass conserving inside)."""
    out = np.zeros(grid.nz * grid.ny * grid.nx, dtype=np.float64)
    if len(xyz) == 0:
        return out.reshape(grid.shape)
    idx = grid.to_index(xyz)
    base = np.floor(idx).astype(np.int64)
    frac = idx - base
    dims = np.array(grid.shape)
    for corner in range(8):
        off = np.array([(corner >> 2) & 1, (corner >> 1) & 1, corner & 1])
        c = base + off
        wc = w * np.prod(np.where(off == 1, frac, 1 - frac), axis=1)
        ok = np.all((c >= 0) & (c < dims), axis=1)
        flat = np.ravel_multi_index(c[ok].T, grid.shape)
        out += np.bincount(flat, weights=wc[ok], minlength=out.size)
    return out.reshape(grid.shape)


def event_weights(ev: EventSet, p: KDEParams) -> np.ndarray:
    n = len(ev)
    if p.weighting == "uniform" or n == 0:
        return np.ones(n)
    if p.weighting == "magnitude":
        m = np.nan_to_num(ev.magnitude, nan=np.nanmedian(ev.magnitude))
        w = 10.0 ** (p.magnitude_beta * (m - m.mean()))
    else:
        t = ev.t_days
        w = np.exp(-(t.max() - t) / max(p.temporal_tau_days, 1e-6))
    return w * (n / w.sum())  # normalised so the total mass still equals N


def event_bandwidths(ev: EventSet, p: KDEParams) -> tuple[np.ndarray, np.ndarray]:
    n = len(ev)
    sh = np.full(n, p.bandwidth_h_km)
    sv = np.full(n, p.bandwidth_v_km)
    if p.uncertainty_aware:
        hu = np.zeros(n) if ev.h_unc is None else np.nan_to_num(ev.h_unc, nan=p.default_h_uncertainty_km)
        vu = np.zeros(n) if ev.v_unc is None else np.nan_to_num(ev.v_unc, nan=0.0)
        sh = np.sqrt(sh ** 2 + hu ** 2)
        sv = np.sqrt(sv ** 2 + vu ** 2)
    if p.fixed_depth_mode == "inflate" and ev.depth_fixed is not None:
        sv = np.where(ev.depth_fixed, np.sqrt(sv ** 2 + p.fixed_depth_sigma_km ** 2), sv)
    return np.clip(sh, H_MIN, 3 * H_MAX), np.clip(sv, 0.5, 3 * H_MAX)


def _classes(sh: np.ndarray, sv: np.ndarray, step: float):
    keys = np.column_stack([np.round(np.log(sh) / step), np.round(np.log(sv) / step)]).astype(np.int64)
    uniq, inv = np.unique(keys, axis=0, return_inverse=True)
    inv = inv.ravel()
    for k, (kh, kv) in enumerate(uniq):
        yield inv == k, float(np.exp(kh * step)), float(np.exp(kv * step))


def _convolve_classes(grid: Grid, xyz, w, sh, sv, step) -> np.ndarray:
    rho = np.zeros(grid.shape)
    # Hypocentres reported above sea level are deposited in the top layer (mass conserving).
    xyz = xyz.copy()
    xyz[:, 2] = np.minimum(xyz[:, 2], grid.z0 + grid.dz * (grid.nz - 1))
    for mask, h, v in _classes(sh, sv, step):
        dep = deposit(grid, xyz[mask], w[mask])
        rho += gaussian_filter(dep, sigma=(v / grid.dz, h / grid.dy, h / grid.dx), mode=("reflect", "constant", "constant"), truncate=3.5)
    return rho / grid.voxel_volume


def sample(grid: Grid, field: np.ndarray, xyz: np.ndarray) -> np.ndarray:
    return map_coordinates(field, grid.to_index(xyz).T, order=1, mode="constant", cval=0.0)


def prepare_events(ev: EventSet, p: KDEParams) -> EventSet:
    if p.fixed_depth_mode == "exclude" and ev.depth_fixed is not None:
        return ev.subset(~ev.depth_fixed)
    return ev


def kde3d(grid: Grid, ev: EventSet, p: KDEParams, cancel=None,
          resample_weights: np.ndarray | None = None) -> tuple[np.ndarray, dict]:
    """Return (density field [events/km³] with shape grid.shape, diagnostics).

    `resample_weights` (aligned with `ev` before fixed-depth exclusion) multiplies the
    event weights; used for Poisson-bootstrap stability analysis."""
    p = p.validate()
    if resample_weights is not None:
        ev = EventSet(ev.xyz, ev.magnitude, ev.t_days, ev.h_unc, ev.v_unc, ev.depth_fixed, ev.ids,
                      {"rw": resample_weights})
    ev2 = prepare_events(ev, p)
    rw = None
    if resample_weights is not None:
        rw = resample_weights if len(ev2) == len(ev) else resample_weights[~ev.depth_fixed]
    ev = ev2
    w = event_weights(ev, p)
    if rw is not None:
        w = w * rw
    sh, sv = event_bandwidths(ev, p)
    diag = {"n_events": int(len(ev))}
    if p.kernel == "adaptive" and len(ev) > 10:
        pilot = _convolve_classes(grid, ev.xyz, w, sh, sv, p.class_step)
        f = np.maximum(sample(grid, pilot, ev.xyz), 1e-12)
        g = np.exp(np.mean(np.log(f)))
        lam = np.clip((f / g) ** (-p.adaptive_alpha), 0.25, 4.0)
        sh = np.clip(sh * lam, H_MIN, 3 * H_MAX)
        sv = np.clip(sv * lam, 0.5, 3 * H_MAX)
        diag["adaptive_lambda"] = {"p05": float(np.percentile(lam, 5)), "median": float(np.median(lam)),
                                   "p95": float(np.percentile(lam, 95))}
        if cancel and cancel():
            raise InterruptedError
    rho = _convolve_classes(grid, ev.xyz, w, sh, sv, p.class_step)
    diag.update({"bandwidth_h_median": float(np.median(sh)) if len(sh) else None,
                 "bandwidth_v_median": float(np.median(sv)) if len(sv) else None,
                 "mass_in_grid": float(rho.sum() * grid.voxel_volume), "max_density": float(rho.max())})
    return rho.astype(np.float32), diag
