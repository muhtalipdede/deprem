"""Binary point transfer (SAP1): magic, uint32 header length, JSON header, column blobs."""
from __future__ import annotations

import json
import struct

import numpy as np
import pandas as pd

from ..catalog.filters import days_since_epoch
from ..catalog.schema import SOURCE_CODES
from ..geo.projection import to_xy

MAGIC = b"SAP1"


def pack_points(df: pd.DataFrame, meta: dict | None = None, extra: dict | None = None) -> bytes:
    x, y = to_xy(df["longitude"].to_numpy(), df["latitude"].to_numpy())
    cols = {
        "x": (x, "<f4"), "y": (y, "<f4"), "z": (-df["depth_km"].to_numpy(float), "<f4"),
        "mag": (df["magnitude"].to_numpy(float), "<f4"),
        "t": (days_since_epoch(df["time"]), "<f4"),
        "lon": (df["longitude"].to_numpy(float), "<f4"), "lat": (df["latitude"].to_numpy(float), "<f4"),
        "flags": (df["depth_fixed"].to_numpy(bool).astype(np.uint8), "u1"),
        "src": (df["source"].map(SOURCE_CODES).fillna(255).to_numpy(np.uint8), "u1"),
        **(extra or {}),
    }
    blobs, entries, off = [], [], 0
    for name, (arr, dt) in cols.items():
        b = np.ascontiguousarray(arr, dtype=dt).tobytes()
        pad = (4 - len(b) % 4) % 4
        entries.append({"name": name, "dtype": dt.strip("<"), "offset": off, "length": len(b)})
        blobs.append(b + b"\0" * pad)
        off += len(b) + pad
    header = {"n": int(len(df)), "columns": entries, "sources": list(SOURCE_CODES),
              "t_units": "days since 1970-01-01T00:00:00Z", "flags": {"bit0": "depth_fixed"},
              "coordinates": "x/y km (TR-LCC), z km up (= −depth)", **(meta or {})}
    hb = json.dumps(header, default=str).encode()
    hb += b" " * ((4 - len(hb) % 4) % 4)
    return MAGIC + struct.pack("<I", len(hb)) + hb + b"".join(blobs)
