"""USGS ComCat FDSN event web service (CSV format carries location errors)."""
from __future__ import annotations

import io
import json
import logging
from datetime import datetime

import pandas as pd

from ...config import STUDY_REGION, Region
from ..http import CachedClient
from ..schema import conform, empty_frame
from ._windows import iso, time_windows

log = logging.getLogger(__name__)
URL = "https://earthquake.usgs.gov/fdsnws/event/1/query"
LIMIT = 20000


def parse_usgs_csv(text: str) -> pd.DataFrame:
    if not text.strip():
        return empty_frame()
    df = pd.read_csv(io.StringIO(text))
    if df.empty:
        return empty_frame()
    depth_err = pd.to_numeric(df.get("depthError"), errors="coerce")
    out = pd.DataFrame({
        "event_id": "usgs:" + df["id"].astype(str),
        "time": pd.to_datetime(df["time"], utc=True, errors="coerce"),
        "latitude": df["latitude"], "longitude": df["longitude"],
        "depth_km": df["depth"], "magnitude": df["mag"], "mag_type": df["magType"],
        "horizontal_uncertainty_km": pd.to_numeric(df.get("horizontalError"), errors="coerce"),
        "depth_uncertainty_km": depth_err.where(depth_err > 0),
        "source": "usgs", "region_name": df.get("place"),
        # ComCat reports depthError == 0 for depths held fixed by the analyst.
        "depth_fixed": (depth_err == 0).fillna(False),
    })
    return conform(out)


def fetch_usgs(start: datetime, end: datetime, region: Region = STUDY_REGION,
               client: CachedClient | None = None, window_days: int = 365,
               min_magnitude: float | None = None) -> pd.DataFrame:
    client = client or CachedClient()
    frames = []
    for t0, t1 in time_windows(start, end, window_days):
        params = {
            "format": "csv", "starttime": iso(t0), "endtime": iso(t1),
            "minlatitude": region.min_lat, "maxlatitude": region.max_lat,
            "minlongitude": region.min_lon, "maxlongitude": region.max_lon,
            "eventtype": "earthquake", "orderby": "time-asc", "limit": LIMIT,
        }
        if min_magnitude is not None:
            params["minmagnitude"] = min_magnitude
        _, body = client.get(URL, params=params, ok_status=(200, 204))
        df = parse_usgs_csv(body.decode("utf-8", "replace"))
        if len(df) >= LIMIT and window_days > 7:
            df = fetch_usgs(t0, t1, region, client, max(window_days // 4, 7), min_magnitude)
        frames.append(df)
        log.info("usgs %s..%s n=%d", iso(t0), iso(t1), len(df))
    return conform(pd.concat(frames, ignore_index=True)) if frames else empty_frame()


def fetch_usgs_focal_mechanisms(start: datetime, end: datetime, region: Region = STUDY_REGION,
                                client: CachedClient | None = None,
                                min_magnitude: float = 4.5) -> pd.DataFrame:
    """Return event_id → preferred nodal plane 1 (strike/dip/rake) for events with a
    moment-tensor or focal-mechanism product."""
    client = client or CachedClient()
    rows = []
    for t0, t1 in time_windows(start, end, 3650):
        params = {"format": "geojson", "starttime": iso(t0), "endtime": iso(t1),
                  "minlatitude": region.min_lat, "maxlatitude": region.max_lat,
                  "minlongitude": region.min_lon, "maxlongitude": region.max_lon,
                  "minmagnitude": min_magnitude, "producttype": "moment-tensor"}
        _, body = client.get(URL, params=params, ok_status=(200, 204))
        for feat in json.loads(body or b"{}").get("features", []):
            detail_url = feat["properties"].get("detail")
            if not detail_url:
                continue
            _, det = client.get(detail_url)
            products = json.loads(det)["properties"].get("products", {})
            mech = None
            for key in ("moment-tensor", "focal-mechanism"):
                for prod in products.get(key, []):
                    p = prod.get("properties", {})
                    if "nodal-plane-1-strike" in p:
                        rake_key = "nodal-plane-1-rake" if "nodal-plane-1-rake" in p else "nodal-plane-1-slip"
                        mech = {"strike": float(p["nodal-plane-1-strike"]),
                                "dip": float(p["nodal-plane-1-dip"]),
                                "rake": float(p.get(rake_key, "nan"))}
                        if "nodal-plane-2-strike" in p:
                            mech["strike2"] = float(p["nodal-plane-2-strike"])
                            mech["dip2"] = float(p["nodal-plane-2-dip"])
                        mech["product"] = key
                        break
                if mech:
                    break
            if mech:
                rows.append({"event_id": "usgs:" + feat["id"], "focal_mechanism": json.dumps(mech)})
    return pd.DataFrame(rows, columns=["event_id", "focal_mechanism"]) if rows else \
        pd.DataFrame({"event_id": pd.Series(dtype="string"), "focal_mechanism": pd.Series(dtype="string")})

