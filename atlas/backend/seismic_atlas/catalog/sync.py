"""Incremental synchronisation: fetch → validate → flag depth quality → merge → dedupe → store."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd

from .dedup import deduplicate
from .quality import flag_fixed_depths
from .schema import conform
from .store import load_catalog, load_state, save_catalog, save_state
from .validate import validate

log = logging.getLogger(__name__)
OVERLAP = timedelta(days=3)  # re-fetch recent days to pick up revised solutions


def merge_records(existing: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame:
    """Upsert by event_id; new solutions replace older revisions."""
    if existing.empty:
        return conform(new)
    keep = existing[~existing["event_id"].isin(new["event_id"])]
    return conform(pd.concat([keep, new], ignore_index=True))


def ingest(new: pd.DataFrame, path: Path | None = None, label: str = "ingest") -> dict:
    cat = load_catalog(path)
    new_valid, vreport = validate(conform(new))
    merged = merge_records(cat, new_valid)
    merged, qreport = flag_fixed_depths(merged)
    merged, dreport = deduplicate(merged)
    save_catalog(merged, path)
    state = load_state(path)
    report = {"label": label, "at": datetime.now(timezone.utc).isoformat(), "validation": vreport,
              "depth_quality": qreport, "dedup": dreport, "total": int(len(merged))}
    state["reports"] = (state.get("reports", []) + [report])[-50:]
    save_state(state, path)
    return report


def sync(sources: list[str], start: datetime | None = None, end: datetime | None = None,
         path: Path | None = None, **fetch_kw) -> dict:
    from .sources import FETCHERS

    end = end or datetime.now(timezone.utc)
    state = load_state(path)
    reports = {}
    for name in sources:
        last = state.get("sources", {}).get(name, {}).get("synced_until")
        t0 = start or (datetime.fromisoformat(last) - OVERLAP if last else end - timedelta(days=365 * 10 + 3))
        log.info("sync %s from %s to %s", name, t0, end)
        df = FETCHERS[name](t0, end, **fetch_kw)
        rep = ingest(df, path, label=f"sync:{name}")
        state = load_state(path)
        state.setdefault("sources", {})[name] = {"synced_until": end.isoformat(), "fetched": int(len(df))}
        save_state(state, path)
        reports[name] = rep
    return reports
