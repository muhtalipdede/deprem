"""Asynchronous, cancellable reconstruction jobs.

Each job runs in its own process (so cancellation is immediate and the API
event loop is never blocked) and writes into a content-addressed cache
directory. Identical requests on the same catalog reuse the cached result.
"""
from __future__ import annotations

import json
import multiprocessing as mp
import shutil
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path

from ..recon.pipeline import ReconRequest, catalog_token, result_dir

_CTX = mp.get_context("spawn")


def _worker(req_dict: dict, key: str, status_path: str) -> None:
    import logging

    from ..catalog.store import load_catalog
    from ..recon.pipeline import run_reconstruction, save_result

    sp = Path(status_path)

    def progress(stage, frac):
        sp.write_text(json.dumps({"state": "running", "stage": stage, "progress": frac}))

    try:
        logging.basicConfig(level=logging.INFO)
        progress("loading", 0.01)
        req = ReconRequest.from_dict(req_dict)
        res = run_reconstruction(load_catalog(), req, progress=progress, key=key)
        save_result(res)
        sp.write_text(json.dumps({"state": "done", "stage": "done", "progress": 1.0}))
    except Exception as exc:  # noqa: BLE001
        sp.write_text(json.dumps({"state": "error", "error": f"{type(exc).__name__}: {exc}",
                                  "trace": traceback.format_exc()[-2000:]}))


@dataclass
class Job:
    key: str
    request: dict
    proc: mp.Process | None = None
    started: float = field(default_factory=time.time)


class JobManager:
    def __init__(self, max_concurrent: int = 2):
        self.jobs: dict[str, Job] = {}
        self.max_concurrent = max_concurrent

    def submit(self, req: ReconRequest) -> dict:
        key = req.cache_key(catalog_token())
        d = result_dir(key)
        if (d / "meta.json").exists():
            return {"job_id": key, "state": "done", "cached": True}
        job = self.jobs.get(key)
        if job and job.proc and job.proc.is_alive():
            return {"job_id": key, **self.status(key)}
        running = [j for j in self.jobs.values() if j.proc and j.proc.is_alive()]
        if len(running) >= self.max_concurrent:
            # Newest request wins: cancel the oldest running job (typical slider interaction).
            self.cancel(min(running, key=lambda j: j.started).key)
        d.mkdir(parents=True, exist_ok=True)
        (d / "status.json").write_text(json.dumps({"state": "queued", "progress": 0}))
        proc = _CTX.Process(target=_worker, args=(req.to_dict(), key, str(d / "status.json")), daemon=True)
        proc.start()
        self.jobs[key] = Job(key, req.to_dict(), proc)
        return {"job_id": key, "state": "queued", "cached": False}

    def status(self, key: str) -> dict:
        d = result_dir(key)
        if (d / "meta.json").exists():
            return {"state": "done", "progress": 1.0}
        sp = d / "status.json"
        if not sp.exists():
            return {"state": "unknown"}
        st = json.loads(sp.read_text() or "{}")
        job = self.jobs.get(key)
        if st.get("state") in ("queued", "running") and job and job.proc and not job.proc.is_alive():
            st = {"state": "error", "error": "worker exited unexpectedly"}
        return st

    def cancel(self, key: str) -> dict:
        job = self.jobs.get(key)
        if job and job.proc and job.proc.is_alive():
            job.proc.terminate()
            job.proc.join(5)
        d = result_dir(key)
        if d.exists() and not (d / "meta.json").exists():
            shutil.rmtree(d, ignore_errors=True)
        self.jobs.pop(key, None)
        return {"job_id": key, "state": "cancelled"}
