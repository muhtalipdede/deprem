# Architecture

```
            ┌──────────────── catalogs ────────────────┐
            │ AFAD apiv2 · USGS FDSN · EMSC FDSN ·     │
            │ legacy AFAD CSV · (Kandilli local file)  │
            └───────────────────┬──────────────────────┘
                                ▼
 seismic_atlas.catalog   fetch (retry, cache, windows/paging) → validate → flag fixed depths
                         → upsert by id → cross-catalog dedup → Parquet store + sync state
                                ▼
 seismic_atlas.geo       TR-LCC projection (pyproj) · regions · assets (Natural Earth, GEM, terrain)
                                ▼
 seismic_atlas.recon     grid (voxel budget) → kde (A) → isosurface (B) ─┐
                         clustering (HDBSCAN) → tubes (C) · faultplanes (D) ─┤→ pipeline (cache key)
                                ▼                                          │
 seismic_atlas.api       FastAPI · job processes (cancel = terminate) ◀────┘
                         binary transfer: SAP1 points, SAM1 meshes, SAD1 density, SAT1 terrain
 seismic_atlas.export    GLB · OBJ · VTK · VTI · NPZ · CSV · GeoJSON (metadata in every file)
 seismic_atlas.cli       import-legacy · sync · focal-mechanisms · build-assets · build-static · serve
                                ▼
 atlas/web (Next.js)     data.ts: static files or API · controller.ts: precomputed / preview / server
                         recon.worker.ts: KDE + marching cubes + labelling + sections (off main thread)
                         scene/: R3F scene (Z-up, km units, exaggeration = group scale only)
                         panels/: controls, info, cross-section chart, timeline (TR/EN)
```

## Design decisions

* **Measured vs inferred vs visual** are separated in data structures (catalog vs result meta),
  in the UI (coloured dots in every stat row) and in exports (`integrity` block).
* **No dense national high-resolution grid**: every grid is budgeted; regional analysis uses the same
  budget over a smaller box. Sparse tiling is a possible future optimisation.
* **Reproducibility**: results are cached by a hash of the full request + catalog token + software
  version; every export carries the request, CRS, units and data summary.
* **Static first**: `build-static` precomputes national and 10 regional reconstructions so the client
  works on any static host; the worker reproduces Method A+B for interactive changes. When an API is
  configured (`NEXT_PUBLIC_API_BASE`), recomputation runs as server jobs.
* **GPU filtering**: time, magnitude and depth filters of the point cloud are shader uniforms, so the
  timeline animates 300k points without re-uploading buffers.
* **Labels** are projected into a single DOM overlay each frame instead of one React root per label.
