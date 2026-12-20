from __future__ import annotations

from datetime import datetime, timedelta, timezone


def time_windows(start: datetime, end: datetime, days: int):
    """Yield [t0, t1) windows covering [start, end)."""
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    t = start
    step = timedelta(days=days)
    while t < end:
        t1 = min(t + step, end)
        yield t, t1
        t = t1


def iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
