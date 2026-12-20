"""Command-line interface: `seismic-atlas <command>`."""
from __future__ import annotations

import argparse
import gzip
import json
import logging
import shutil
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

log = logging.getLogger("seismic_atlas")


def _finite(o):
    """Recursively replace NaN/inf with None so output is strict JSON."""
    if isinstance(o, float):
        return o if np.isfinite(o) else None
    if isinstance(o, dict):
        return {k: _finite(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_finite(v) for v in o]
    if isinstance(o, np.generic):
        return _finite(o.item())
    if isinstance(o, np.ndarray):
        return _finite(o.tolist())
    return o


def _dumps(o, default=str, **kw) -> str:
    return json.dumps(_finite(o), default=default, allow_nan=False, **kw)


def _pack_terrain(t: dict) -> bytes:
    h = np.round(t["heights"]).astype("<i2")
    hdr = {k: v for k, v in t.items() if k != "heights"}
    hdr["dtype"] = "int16"
    hb = json.dumps(hdr).encode()
    hb += b" " * ((4 - len(hb) % 4) % 4)
    return b"SAT1" + struct.pack("<I", len(hb)) + hb + h.tobytes()


def cmd_import_legacy(a):
    from .catalog.sources import load_legacy_afad_csv
    from .catalog.sync import ingest
    rep = ingest(load_legacy_afad_csv(a.path), label=f"legacy:{a.path}")
    print(json.dumps(rep, indent=1, default=str))


def cmd_sync(a):
    from .catalog.sync import sync
    start = datetime.fromisoformat(a.start).replace(tzinfo=timezone.utc) if a.start else None
    end = datetime.fromisoformat(a.end).replace(tzinfo=timezone.utc) if a.end else None
    rep = sync(a.sources.split(","), start, end)
    print(json.dumps(rep, indent=1, default=str))


def cmd_focal(a):
    from .catalog.sources import fetch_usgs_focal_mechanisms
    from .catalog.store import load_catalog, save_catalog
    start = datetime.fromisoformat(a.start).replace(tzinfo=timezone.utc)
    mech = fetch_usgs_focal_mechanisms(start, datetime.now(timezone.utc), min_magnitude=a.min_mag)
    df = load_catalog()
    m = dict(zip(mech["event_id"], mech["focal_mechanism"]))
    df["focal_mechanism"] = [m.get(i, fm) for i, fm in zip(df["event_id"], df["focal_mechanism"])]
    save_catalog(df)
    print(f"attached {len(m)} focal mechanisms")


def _plates():
    from .catalog.http import CachedClient
    from .geo.plates import build_plates
    return build_plates(CachedClient())


def cmd_build_plates(a):
    from .config import data_dir
    from .geo.assets import write_json
    out = Path(a.out) if a.out else data_dir() / "assets"
    write_json(_plates(), out / "plates.json")
    print(f"plates written to {out}")


def cmd_build_assets(a):
    from .config import data_dir
    from .geo.assets import build_boundaries, build_faults, build_places, build_terrain, write_json
    out = Path(a.out) if a.out else data_dir() / "assets"
    write_json(build_boundaries(), out / "boundaries.json")
    write_json(build_places(), out / "places.json")
    write_json(build_faults(), out / "faults.json")
    write_json(_plates(), out / "plates.json")
    (out / "terrain.bin").write_bytes(_pack_terrain(build_terrain(z=a.terrain_zoom, out_res_km=a.terrain_res)))
    print(f"assets written to {out}")


STATIC_RECONS = {
    # National scale uses broader kernels on a coarser grid; regional reconstructions use narrower
    # kernels on finer grids (the voxel budget is the same, the box is smaller).
    "national": {"region": None, "resolution_km": 4.0, "kde": {"bandwidth_h_km": 8, "bandwidth_v_km": 4}},
    "marmara": {"region": "marmara", "resolution_km": 1.5, "kde": {"bandwidth_h_km": 4, "bandwidth_v_km": 2.5}},
    "istanbul": {"region": "istanbul", "resolution_km": 1.0, "kde": {"bandwidth_h_km": 3, "bandwidth_v_km": 2}},
    "naf": {"region": "naf", "resolution_km": 2.0, "kde": {"bandwidth_h_km": 5, "bandwidth_v_km": 3}},
    "eaf": {"region": "eaf", "resolution_km": 1.5, "kde": {"bandwidth_h_km": 4, "bandwidth_v_km": 2.5}},
    "kahramanmaras": {"region": "kahramanmaras", "resolution_km": 1.0, "kde": {"bandwidth_h_km": 3, "bandwidth_v_km": 2}},
    "van": {"region": "van", "resolution_km": 1.0, "kde": {"bandwidth_h_km": 3, "bandwidth_v_km": 2}},
    "aegean": {"region": "aegean", "resolution_km": 1.5, "kde": {"bandwidth_h_km": 4, "bandwidth_v_km": 2.5}},
    "izmir": {"region": "izmir", "resolution_km": 1.0, "kde": {"bandwidth_h_km": 3, "bandwidth_v_km": 2}},
    "eastern_anatolia": {"region": "eastern_anatolia", "resolution_km": 2.0, "kde": {"bandwidth_h_km": 5, "bandwidth_v_km": 3}},
    "mediterranean": {"region": "mediterranean", "resolution_km": 2.0, "kde": {"bandwidth_h_km": 5, "bandwidth_v_km": 3}},
}


def cmd_build_static(a):
    """Precompute everything the web client needs to run without the API."""
    import pandas as pd

    from .api.points import pack_points
    from .catalog.completeness import completeness_report
    from .catalog.filters import CatalogFilter, apply_filter
    from .catalog.store import load_catalog, load_state
    from .config import data_dir
    from .geo.projection import projection_metadata
    from .geo.regions import REGIONS
    from .recon.pipeline import ReconRequest, density_quantised, run_reconstruction
    from .recon.mesh import pack_meshes
    from .api.app import DISCLAIMER

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    df = load_catalog()
    filt = CatalogFilter(start=a.start)
    sel = apply_filter(df, filt).sort_values("magnitude", ascending=False, kind="stable")
    (out / "points").mkdir(exist_ok=True)
    for old in (out / "points").glob("*.bin"):
        old.unlink()
    chunks = []
    for i in range(0, len(sel), a.chunk):
        name = f"points-{i // a.chunk}.bin"
        (out / "points" / name).write_bytes(pack_points(sel.iloc[i:i + a.chunk], {"total": len(sel), "offset": i}))
        chunks.append(name)
    assets = data_dir() / "assets"
    (out / "geo").mkdir(exist_ok=True)
    for name in ("boundaries.json", "faults.json", "places.json", "plates.json", "terrain.bin"):
        shutil.copy(assets / name, out / "geo" / name)
    rep = completeness_report(sel)
    state = load_state()
    last = state.get("reports", [])[-1] if state.get("reports") else {}
    recons = {}
    names = a.recons.split(",") if a.recons else list(STATIC_RECONS)
    for name in names:
        spec = STATIC_RECONS[name]
        req = ReconRequest.from_dict({**spec, "algorithms": ["isosurface", "tubes", "planes"], "bootstrap": a.bootstrap,
                                      "filter": {"start": a.start}})
        log.info("reconstructing %s", name)
        res = run_reconstruction(df, req, key=name)
        d = out / "recon" / name
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.bin*"):
            old.unlink()
        # gzip-compressed binaries: the web client inflates them with DecompressionStream.
        (d / "meshes.bin.gz").write_bytes(gzip.compress(pack_meshes(res.meshes, {"structures": res.structures}), 6))
        tubes = [{**t, "points": np.round(t["points"], 3).tolist(), "radii": np.round(t["radii"], 3).tolist()} for t in res.tubes]
        (d / "tubes.json").write_text(_dumps(tubes, default=float, separators=(",", ":")))
        planes = [{**p, "polygon": np.round(p["polygon"], 3).tolist()} for p in res.planes]
        (d / "planes.json").write_text(_dumps(planes, default=float, separators=(",", ":")))
        meta = {**res.meta, "structures": res.structures,
                "tubes_list": [{k: v for k, v in t.items() if k not in ("points", "radii")} for t in res.tubes],
                "planes_list": [{k: v for k, v in p.items() if k != "polygon"} for p in planes]}
        (d / "meta.json").write_text(_dumps(meta))
        if res.density is not None:
            qb, qmeta = density_quantised(res)
            hb = _dumps(qmeta).encode()
            hb += b" " * ((4 - len(hb) % 4) % 4)
            (d / "density.bin.gz").write_bytes(gzip.compress(b"SAD1" + struct.pack("<I", len(hb)) + hb + qb, 6))
        recons[name] = {"region": spec["region"], "resolution_km": spec["resolution_km"],
                        "n_structures": len(res.structures), "n_tubes": len(res.tubes), "n_planes": len(res.planes),
                        "request": req.to_dict()}
    manifest = {
        "generated_utc": pd.Timestamp.now(tz="UTC").isoformat(), "mode": "static",
        "catalog_filter": filt.to_dict(), "points": {"chunks": chunks, "total": int(len(sel))},
        "summary": {"n_events": int(len(sel)), "sources": rep["by_source"], "completeness": rep["overall"],
                    "by_year": rep["by_year"], "depth_quality": last.get("depth_quality"),
                    "time_range": [sel["time"].min().isoformat(), sel["time"].max().isoformat()],
                    "sync": state.get("sources", {})},
        "recons": recons, "regions": REGIONS, "projection": projection_metadata(), "disclaimer": DISCLAIMER,
    }
    (out / "manifest.json").write_text(_dumps(manifest))
    print(f"static data written to {out} ({len(sel)} events, {len(recons)} reconstructions)")


def cmd_build_sequences(a):
    """Write per-sequence event extracts for the story (replay) mode."""
    from .api.points import pack_points
    from .catalog.store import load_catalog
    from .story.sequences import SEQUENCES, extract_sequence

    out = Path(a.out) / "sequences"
    out.mkdir(parents=True, exist_ok=True)
    df = load_catalog()
    import base64
    from .config import data_dir
    from .forecast.stress_transfer import stress_products
    faults = json.loads((data_dir() / "assets" / "faults.json").read_text())["faults"]
    index = []
    for spec in SEQUENCES:
        r = extract_sequence(df, spec)
        if r is None:
            log.warning("sequence %s: no mainshock found in the catalogue", spec.id)
            continue
        meta, ev = r
        blob = pack_points(ev, {"total": len(ev), "sequence": spec.id},
                           extra={"dt_s": (ev["dt_s"].to_numpy(float), "<f4")})
        (out / f"{spec.id}.bin.gz").write_bytes(gzip.compress(blob, 6))
        try:
            st = stress_products(meta, ev, faults)
            g = st["map"].pop("dcfs_bar")
            # int8, asinh-compressed: v = S * sinh(q / 127 * asinh(VMAX / S))
            S, VMAX = 0.05, 50.0
            q = np.clip(np.round(127 * np.arcsinh(g / S) / np.arcsinh(VMAX / S)), -127, 127).astype(np.int8)
            st["map"].update({"encoding": "int8 asinh", "scale_bar": S, "vmax_bar": VMAX, "data": base64.b64encode(q.tobytes()).decode()})
            (out / f"{spec.id}.stress.json").write_text(_dumps(st, separators=(",", ":")))
            meta["stress"] = {"model": st["model"], "validation": st["validation"], "receiver_mechanism": st["receiver_mechanism"]}
        except Exception as e:  # pragma: no cover - keep the replay even if the stress model fails
            log.warning("stress transfer for %s failed: %s", spec.id, e)
        index.append(meta)
        log.info("sequence %s: M%.1f, %d events (%d before, %d after)", spec.id, meta["mainshock"]["magnitude"],
                 meta["n_events"], meta["n_before"], meta["n_after"])
    (out / "index.json").write_text(_dumps({"sequences": index, "note": "Replays of catalogued events. Not a forecast."}))
    print(f"{len(index)} sequences written to {out}")


def cmd_build_gaps(a):
    """Seismic-gap indicator: time since last large rupture and slip deficit on GEM faults."""
    from .catalog.http import CachedClient
    from .config import data_dir
    from .forecast.seismic_gaps import fetch_usgs, seismic_gaps
    import pandas as pd

    assets = data_dir() / "assets"
    faults = json.loads((assets / "faults.json").read_text())["faults"]
    plates = json.loads((assets / "plates.json").read_text()) if (assets / "plates.json").exists() else None
    usgs = fetch_usgs(CachedClient(), end=a.end)
    seq_dir = Path(a.out) / "sequences"
    stories = []
    if (seq_dir / "index.json").exists():
        for m in json.loads((seq_dir / "index.json").read_text())["sequences"]:
            f = seq_dir / f"{m['id']}.stress.json"
            if f.exists():
                ms = m["mainshock"]
                stories.append({"id": m["id"], "time": pd.Timestamp(ms["time"]), "x": ms["x_km"], "y": ms["y_km"],
                                "patches": json.loads(f.read_text())["patches"]})
    from datetime import datetime, timezone
    ref = datetime.strptime(a.end, "%Y-%m-%d").replace(tzinfo=timezone.utc) if a.end else None
    g = seismic_gaps(faults, usgs, stories, plates, ref)
    out = Path(a.out) / "geo"
    out.mkdir(parents=True, exist_ok=True)
    (out / "gaps.json").write_text(_dumps(g, separators=(",", ":")))
    print(f"gaps: {len(g['faults'])} fault traces, {len(g['events'])} Mw>={g['params']['min_mw']} events -> {out / 'gaps.json'}")


def cmd_build_patterns(a):
    """Statistical patterns in the historical catalogue, each against a baseline."""
    from .catalog.http import CachedClient
    from .catalog.store import load_catalog
    from .config import data_dir
    from .forecast.seismic_gaps import fetch_usgs
    from .patterns.analysis import build_patterns

    out = Path(a.out)
    faults = json.loads((data_dir() / "assets" / "faults.json").read_text())["faults"]
    seqs = json.loads((out / "sequences" / "index.json").read_text())["sequences"]
    gaps = json.loads((out / "geo" / "gaps.json").read_text())
    usgs = fetch_usgs(CachedClient(), end=a.end)
    res = build_patterns(load_catalog(), usgs, seqs, gaps, faults)
    (out / "patterns.json").write_text(_dumps(res, separators=(",", ":")))
    print("patterns:", ", ".join(f"{p['id']}={p['verdict']}" for p in res["patterns"]))


def cmd_build_aftershock(a):
    """Aftershock forecast model calibrated on Türkiye sequences, with pseudo-prospective tests."""
    from .catalog.store import load_catalog
    from .config import data_dir
    from .forecast.aftershock import build_aftershock
    from .forecast.oneyear import place_name
    from .geo.assets import write_json

    res = build_aftershock(load_catalog())
    gz = data_dir() / "assets" / "gazetteer.json"
    places = json.loads(gz.read_text())["places"] if gz.exists() else []
    for e in res["examples"]:
        e["place"] = place_name(places, e["lon"], e["lat"])
    res.pop("test_rows", None)
    write_json(res, Path(a.out) / "aftershock.json")
    p, t = res["params"], res["test"]
    print(f"{res['n_sequences']} sequences; b={p['b']:.2f} p={p['p']:.2f} c={p['c']:.3f} a={p['a_mean']:.2f}±{p['a_sd']:.2f}")
    for g in t["groups"]:
        print(f"  from day {g['T']:.0f}, M>={g['mt']}: observed {g['observed']}/{g['n']}, "
              f"expected {g['p_bayes']['expected']:.1f}, BSS {g['p_bayes']['bss']:.2f}")


def cmd_build_forecast(a):
    """One-year probabilistic forecast with pseudo-prospective tests."""
    import pandas as pd
    from .catalog.http import CachedClient
    from .catalog.store import load_catalog
    from .config import data_dir
    from .forecast.oneyear import build_forecast
    from .forecast.seismic_gaps import fetch_usgs

    out = Path(a.out)
    assets = data_dir() / "assets"
    faults = json.loads((assets / "faults.json").read_text())["faults"]
    gz = assets / "gazetteer.json"
    if not gz.exists():
        from .geo.assets import build_gazetteer, write_json
        write_json(build_gazetteer(), gz)
    places = json.loads(gz.read_text())["places"]
    seq_dir = out / "sequences"
    stories = []
    for m in json.loads((seq_dir / "index.json").read_text())["sequences"]:
        f = seq_dir / f"{m['id']}.stress.json"
        if f.exists():
            stories.append({"id": m["id"], "time": pd.Timestamp(m["mainshock"]["time"]), "x": m["mainshock"]["x_km"],
                            "y": m["mainshock"]["y_km"], "patches": json.loads(f.read_text())["patches"]})
    usgs = fetch_usgs(CachedClient(), end=a.catalog_end)
    res = build_forecast(load_catalog(), usgs, faults, places, stories, a.start, a.end)
    (out / "forecast.json").write_text(_dumps(res, separators=(",", ":")))
    print(f"forecast {a.start}..{a.end}: best={res['best_model']}, P(M>=6 in region)={res['totals']['6.0']['p_region']:.2f}")


def cmd_serve(a):
    import uvicorn
    uvicorn.run("seismic_atlas.api.app:app", host=a.host, port=a.port, reload=False)


def main(argv=None):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    p = argparse.ArgumentParser(prog="seismic-atlas")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("import-legacy", help="import the repository's historical AFAD CSV")
    s.add_argument("path")
    s.set_defaults(fn=cmd_import_legacy)
    s = sub.add_parser("sync", help="incremental sync from online catalogs")
    s.add_argument("--sources", default="afad,usgs,emsc")
    s.add_argument("--start")
    s.add_argument("--end")
    s.set_defaults(fn=cmd_sync)
    s = sub.add_parser("build-plates", help="plate boundaries and GPS plate velocities")
    s.add_argument("--out")
    s.set_defaults(fn=cmd_build_plates)
    s = sub.add_parser("build-sequences", help="event extracts for the story (replay) mode")
    s.add_argument("--out", required=True)
    s.set_defaults(fn=cmd_build_sequences)
    s = sub.add_parser("build-gaps", help="seismic-gap / slip-deficit indicator on GEM faults (USGS 1900+)")
    s.add_argument("--out", required=True)
    s.add_argument("--end", help="reference date YYYY-MM-DD (default today)")
    s.set_defaults(fn=cmd_build_gaps)
    s = sub.add_parser("build-patterns", help="historical patterns vs baselines (needs build-sequences, build-gaps)")
    s.add_argument("--out", required=True)
    s.add_argument("--end", default="2026-12-20")
    s.set_defaults(fn=cmd_build_patterns)
    s = sub.add_parser("build-aftershock", help="aftershock forecast model (R&J + Bayesian update) + tests")
    s.add_argument("--out", required=True)
    s.set_defaults(fn=cmd_build_aftershock)
    s = sub.add_parser("build-forecast", help="1-year probabilistic forecast + pseudo-prospective tests")
    s.add_argument("--out", required=True)
    s.add_argument("--start", default="2027-01-01")
    s.add_argument("--end", default="2028-01-01")
    s.add_argument("--catalog-end", default="2026-12-20")
    s.set_defaults(fn=cmd_build_forecast)
    s = sub.add_parser("focal-mechanisms", help="attach USGS moment-tensor nodal planes")
    s.add_argument("--start", default="2000-01-01")
    s.add_argument("--min-mag", type=float, default=4.5)
    s.set_defaults(fn=cmd_focal)
    s = sub.add_parser("build-assets", help="download boundaries, faults, places and terrain")
    s.add_argument("--out")
    s.add_argument("--terrain-zoom", type=int, default=7)
    s.add_argument("--terrain-res", type=float, default=3.0)
    s.set_defaults(fn=cmd_build_assets)
    s = sub.add_parser("build-static", help="precompute data for the static web client")
    s.add_argument("--out", required=True)
    s.add_argument("--start", default="2014-01-01")
    s.add_argument("--chunk", type=int, default=100_000)
    s.add_argument("--recons", default="")
    s.add_argument("--bootstrap", type=int, default=8)
    s.set_defaults(fn=cmd_build_static)
    s = sub.add_parser("serve", help="run the API server")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8000)
    s.set_defaults(fn=cmd_serve)
    a = p.parse_args(argv)
    a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
