"""Parquet catalog store with sync state (local, reproducible)."""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from ..config import catalog_path
from .schema import conform, empty_frame


def load_catalog(path: Path | None = None) -> pd.DataFrame:
    path = path or catalog_path()
    if not path.exists():
        return empty_frame()
    return conform(pd.read_parquet(path))


def save_catalog(df: pd.DataFrame, path: Path | None = None) -> Path:
    path = path or catalog_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp.parquet")
    conform(df).sort_values("time").to_parquet(tmp, index=False, compression="zstd")
    tmp.replace(path)
    return path


def state_path(path: Path | None = None) -> Path:
    return (path or catalog_path()).with_suffix(".state.json")


def load_state(path: Path | None = None) -> dict:
    p = state_path(path)
    return json.loads(p.read_text()) if p.exists() else {"sources": {}, "reports": []}


def save_state(state: dict, path: Path | None = None) -> None:
    state_path(path).write_text(json.dumps(state, indent=2, default=str))
