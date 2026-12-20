"""EMSC SeismicPortal FDSN event service (text format, limit/offset paging)."""
from __future__ import annotations

import io
import logging
from datetime import datetime

import pandas as pd

from ...config import STUDY_REGION, Region
from ..http import CachedClient
from ..schema import conform, empty_frame
from ._windows import iso, time_windows

log = logging.getLogger(__name__)
URL = "https://www.seismicportal.eu/fdsnws/event/1/query"
PAGE = 10000
TEXT_COLS = ["EventID", "Time", "Latitude", "Longitude", "Depth", "Author", "Catalog", "Contributor",
             "ContributorID", "MagType", "Magnitude", "MagAuthor", "EventLocationName", "EventType"]


def parse_emsc_text(text: str) -> pd.DataFrame:
    lines = [ln for ln in text.splitlines() if ln and not ln.startswith("#")]
    if not lines:
        return empty_frame()
    df = pd.read_csv(io.StringIO("\n".join(lines)), sep="|", header=None,
                                                names=TEXT_COLS, dtype=str)
    out = pd.DataFrame({
        "event_id": "emsc:" + df["EventID"].str.strip(),
        "time": pd.to_datetime(df["Time"], utc=True, errors="coerce"),
        "latitude": df["Latitude"], "longitude": df["Longitude"], "depth_km": df["Depth"],
        "magnitude": df["Magnitude"], "mag_type": df["MagType"].str.strip(),
        "source": "emsc", "region_name": df["EventLocationName"],
    })
    return conform(out)


def fetch_emsc(start: datetime, end: datetime, region: Region = STUDY_REGION,
               client: CachedClient | None = None, window_days: int = 92) -> pd.DataFrame:
    client = client or CachedClient()
    frames = []
    for t0, t1 in time_windows(start, end, window_days):
        offset = 1
        while True:
            params = {"format": "text", "start": iso(t0), "end": iso(t1),
                      "minlat": region.min_lat, "maxlat": region.max_lat,
                      "minlon": region.min_lon, "maxlon": region.max_lon,
                      "limit": PAGE, "offset": offset, "orderby": "time-asc"}
            status, body = client.get(URL, params=params, ok_status=(200, 204))
            df = parse_emsc_text(body.decode("utf-8", "replace")) if status == 200 else empty_frame()
            frames.append(df)
            log.info("emsc %s..%s offset=%d n=%d", iso(t0), iso(t1), offset, len(df))
            if len(df) < PAGE:
                break
            offset += PAGE
    return conform(pd.concat(frames, ignore_index=True)) if frames else empty_frame()
