"""Kandilli Observatory (KOERI, Boğaziçi University).

KOERI publishes a recent-events list (lst0.asp) for public viewing; its terms
do not grant bulk programmatic redistribution, and historical bulk access is
through a request form. The adapter therefore only parses a locally saved
copy of the public listing (path supplied by the user) and never scrapes.
"""
from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path

import pandas as pd

from ..schema import conform, empty_frame

LINE = re.compile(
    r"^(\d{4}\.\d{2}\.\d{2})\s+(\d{2}:\d{2}:\d{2})\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([-.\d]+)\s+([-.\d]+)\s+([-.\d]+)\s+(.+?)\s{2,}")


def parse_kandilli_listing(text: str) -> pd.DataFrame:
    rows = []
    for ln in text.splitlines():
        m = LINE.match(ln.strip())
        if not m:
            continue
        d, t, lat, lon, dep, md, ml, mw, place = m.groups()
        mags = [(float(v), k) for v, k in ((ml, "ML"), (mw, "Mw"), (md, "Md")) if v not in ("-.-", "")]
        mags = [mm for mm in mags if mm[0] > 0]
        mag, mtype = (mags[0] if mags else (float("nan"), None))
        # KOERI listing times are Turkish local time (UTC+3 since 2016).
        ts = pd.Timestamp(f"{d.replace('.', '-')} {t}", tz="Europe/Istanbul").tz_convert("UTC")
        rows.append({"event_id": f"kandilli:{d}{t}{lat}{lon}", "time": ts, "latitude": lat, "longitude": lon,
                     "depth_km": dep, "magnitude": mag, "mag_type": mtype, "source": "kandilli",
                     "region_name": place.strip()})
    return conform(pd.DataFrame(rows)) if rows else empty_frame()


def fetch_kandilli(start: datetime, end: datetime, *_, listing_path: str | None = None, **__) -> pd.DataFrame:
    if not listing_path:
        return empty_frame()
    df = parse_kandilli_listing(Path(listing_path).read_text(encoding="utf-8", errors="replace"))
    return df[(df.time >= pd.Timestamp(start, tz="UTC")) & (df.time < pd.Timestamp(end, tz="UTC"))]
