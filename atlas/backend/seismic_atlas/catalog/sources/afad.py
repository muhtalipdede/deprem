"""AFAD (Disaster and Emergency Management Authority) event service.

Endpoint: https://deprem.afad.gov.tr/apiv2/event/filter
Documented parameters: start, end, minlat, maxlat, minlon, maxlon, minmag,
maxmag, limit, offset, orderby, format=json. Results are paged with
limit/offset inside monthly time windows.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime

import pandas as pd

from ...config import STUDY_REGION, Region
from ..http import CachedClient
from ..schema import conform, empty_frame
from ._windows import iso, time_windows

log = logging.getLogger(__name__)
URL = "https://deprem.afad.gov.tr/apiv2/event/filter"
PAGE = 5000


def parse_afad(records: list[dict]) -> pd.DataFrame:
    if not records:
        return empty_frame()
    df = pd.DataFrame.from_records(records)
    out = pd.DataFrame({
        "event_id": "afad:" + df["eventID"].astype(str),
        "time": pd.to_datetime(df["date"], utc=True, errors="coerce"),  # AFAD 'date' is UTC
        "latitude": pd.to_numeric(df["latitude"], errors="coerce"),
        "longitude": pd.to_numeric(df["longitude"], errors="coerce"),
        "depth_km": pd.to_numeric(df["depth"], errors="coerce"),
        "magnitude": pd.to_numeric(df["magnitude"], errors="coerce"),
        "mag_type": df.get("type", pd.Series(pd.NA, index=df.index)),
        "source": "afad",
        "region_name": df.get("location", pd.Series(pd.NA, index=df.index)),
    })
    return conform(out)


def fetch_afad(start: datetime, end: datetime, region: Region = STUDY_REGION,
               client: CachedClient | None = None, window_days: int = 31) -> pd.DataFrame:
    client = client or CachedClient()
    frames = []
    for t0, t1 in time_windows(start, end, window_days):
        offset = 0
        while True:
            params = {
                "start": iso(t0), "end": iso(t1),
                "minlat": region.min_lat, "maxlat": region.max_lat,
                "minlon": region.min_lon, "maxlon": region.max_lon,
                "orderby": "time", "limit": PAGE, "offset": offset, "format": "json",
            }
            _, body = client.get(URL, params=params)
            recs = json.loads(body or b"[]")
            frames.append(parse_afad(recs))
            log.info("afad %s..%s offset=%d n=%d", iso(t0), iso(t1), offset, len(recs))
            if len(recs) < PAGE:
                break
            offset += PAGE
    return conform(pd.concat(frames, ignore_index=True)) if frames else empty_frame()
