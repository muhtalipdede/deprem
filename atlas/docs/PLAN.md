# Implementation plan and status

| Phase | Scope | Status |
|---|---|---|
| 1 | Catalog ingestion (AFAD, USGS, EMSC, legacy, Kandilli file), validation, dedup, fixed-depth detection, completeness; TR-LCC projection; boundary/terrain; R3F scene; points | done (USGS/EMSC synced to 2026-12-19; AFAD API returned no events from the build environment) |
| 2 | 3D KDE (isotropic/anisotropic/adaptive/uncertainty-aware, weights), Marching Cubes structures, smoothing, decimation, support statistics, reconstruction controls | done |
| 3 | HDBSCAN, neighbourhood PCA, gap-respecting graph skeletons, B-spline centre-lines, variable-radius tubes | done |
| 4 | GEM fault traces, experimental plane estimation (RANSAC/MCD/bootstrap, focal-mechanism check), 11 regional presets + custom box, cross-sections (2D chart + clipping) | done |
| 5 | Timeline (cumulative/sliding, density animation), validation (synthetic tests, sensitivity, bootstrap, bridge test, completeness, declustering), uncertainty colouring, exports, progressive loading, workers | done |

## Next steps
* Re-sync AFAD from a network where its API answers, to replace EMSC solutions for 2024 → .
* Attach focal mechanisms (`seismic-atlas focal-mechanisms`) and surface them in the plane panel.
* Optional PostGIS mirror of the Parquet store for multi-user deployments.
* Sparse/tiled KDE for very high-resolution national runs.
