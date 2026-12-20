"""Budgeted regular grids in projected kilometres.

A national-scale grid never exceeds `max_voxels`; when the requested
resolution would exceed the budget, the voxel size is coarsened and the
effective resolution is reported. Regional reconstructions use the same
budget over a much smaller box, so they automatically run at higher
resolution.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np


@dataclass(frozen=True)
class Grid:
    x0: float  # centre of the first voxel, km
    y0: float
    z0: float  # deepest voxel centre (negative), km
    dx: float
    dy: float
    dz: float
    nx: int
    ny: int
    nz: int

    @property
    def shape(self) -> tuple[int, int, int]:
        """Array shape (nz, ny, nx)."""
        return (self.nz, self.ny, self.nx)

    @property
    def voxel_volume(self) -> float:
        return self.dx * self.dy * self.dz

    def axes(self):
        return (self.z0 + self.dz * np.arange(self.nz), self.y0 + self.dy * np.arange(self.ny),
                self.x0 + self.dx * np.arange(self.nx))

    def to_index(self, xyz: np.ndarray) -> np.ndarray:
        """Continuous (iz, iy, ix) index coordinates of points."""
        xyz = np.asarray(xyz, float)
        return np.column_stack([(xyz[:, 2] - self.z0) / self.dz, (xyz[:, 1] - self.y0) / self.dy,
                                (xyz[:, 0] - self.x0) / self.dx])

    def index_to_xyz(self, izyx: np.ndarray) -> np.ndarray:
        izyx = np.asarray(izyx, float)
        return np.column_stack([self.x0 + izyx[:, 2] * self.dx, self.y0 + izyx[:, 1] * self.dy,
                                self.z0 + izyx[:, 0] * self.dz])

    def to_dict(self) -> dict:
        return asdict(self)


def make_grid(xmin: float, xmax: float, ymin: float, ymax: float, zmin: float, zmax: float,
              res_h: float, res_v: float | None = None, max_voxels: int = 6_000_000,
              pad: float = 0.0) -> Grid:
    """Grid covering [xmin,xmax]×[ymin,ymax]×[zmin,zmax] (+pad), coarsened to fit the budget."""
    res_v = res_v or res_h
    xmin, xmax, ymin, ymax = xmin - pad, xmax + pad, ymin - pad, ymax + pad
    zmin = min(zmin, 0.0) - pad
    lx, ly, lz = xmax - xmin, ymax - ymin, max(-zmin, res_v)
    scale = 1.0
    while True:
        dx, dz = res_h * scale, res_v * scale
        nx, ny, nz = int(np.ceil(lx / dx)) + 1, int(np.ceil(ly / dx)) + 1, int(np.ceil(lz / dz))
        if nx * ny * nz <= max_voxels:
            break
        scale *= 1.05
    # The upper face of the top voxel layer is the sea-level surface z = 0, so the KDE can
    # reflect kernel mass at the free surface (boundary-corrected KDE) instead of losing it.
    z0 = -dz * (nz - 0.5)
    return Grid(x0=xmin, y0=ymin, z0=z0, dx=dx, dy=dx, dz=dz, nx=nx, ny=ny, nz=nz)
