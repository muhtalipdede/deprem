"""Statistical patterns in the historical catalogue, each tested against a baseline.

Every analysis returns a dict with an id, a verdict (holds / weak / does_not_hold), the numbers behind
it and a small chart payload. The verdicts are about the data in this catalogue; none of them is a
prediction method. Random baselines use a fixed seed so the build is reproducible.

Analyses
  * foreshocks     - share of mainshocks preceded by M>=Mc events vs random windows at the same place,
                     and the reverse view: how many M>=4 events were followed by a larger M>=5.5
  * b_value        - b in the year before mainshocks vs the 1-3 years before, against random controls
  * quiescence     - declustered rate in the year before mainshocks vs the 3 years before, vs controls
  * bath           - magnitude gap between mainshock and largest aftershock (Bath's law ~1.2)
  * omori          - modified Omori p for the story sequences (MLE)
  * naf_migration  - westward migration of M>=6.8 ruptures on the North Anatolian Fault 1939-1999
  * clustering     - inter-event times of M>=6 since 1900 (coefficient of variation vs Poisson)
  * gutenberg      - G-R extrapolation from 2008+ small events vs the observed M>=7 rate since 1900
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import optimize, stats
from scipy.spatial import cKDTree

from ..catalog.completeness import b_value, mc_maxc
from ..catalog.decluster import gardner_knopoff, gk_windows
from ..geo.projection import to_xy

SEED = 20261220
DAY = 86400.0


def _verdict(holds: bool, weak: bool = False) -> str:
    return "holds" if holds else ("weak" if weak else "does_not_hold")


def prepare(df: pd.DataFrame, start="2008-01-01") -> pd.DataFrame:
    d = df[(df["time"] >= pd.Timestamp(start, tz="UTC")) & df["magnitude"].notna()].copy()
    d["x"], d["y"] = to_xy(d["longitude"].to_numpy(float), d["latitude"].to_numpy(float))
    d = d.sort_values("time").reset_index(drop=True)
    d["t"] = (d["time"] - d["time"].min()).dt.total_seconds().to_numpy() / DAY
    d["main"] = gardner_knopoff(d["t"].to_numpy(), d["x"].to_numpy(), d["y"].to_numpy(), d["magnitude"].to_numpy())
    return d


def _mainshocks(d: pd.DataFrame, mmin=5.5, after_day=0.0):
    return d[(d["magnitude"] >= mmin) & d["main"] & (d["t"] >= after_day)]


def foreshocks(d: pd.DataFrame, mc=3.0, radius_km=20.0, window_d=7.0, n_random=200) -> dict:
    rng = np.random.default_rng(SEED)
    sel = d["magnitude"].to_numpy() >= mc
    xs, ys, ts, ms = (d[c].to_numpy()[sel] for c in ("x", "y", "t", "magnitude"))
    tree = cKDTree(np.c_[xs, ys])
    T0, T1 = d["t"].min(), d["t"].max()
    M = _mainshocks(d)
    had, base = [], []
    for r in M.itertuples():
        ii = tree.query_ball_point([r.x, r.y], radius_km)
        tt = np.sort(ts[ii])
        n = np.searchsorted(tt, r.t, "left") - np.searchsorted(tt, r.t - window_d, "left")
        had.append(n > 0)
        st = rng.uniform(T0, T1 - window_d, 3 * n_random)
        st = st[np.abs(st - r.t) > 365][:n_random]
        c = np.searchsorted(tt, st + window_d) - np.searchsorted(tt, st)
        base.append((c > 0).mean())
    had, base = np.array(had), np.array(base)
    k, n = int(had.sum()), len(had)
    p_chance = float(base.mean())
    pval = float(stats.binomtest(k, n, p_chance, alternative="greater").pvalue) if n else 1.0
    # reverse: M>=4 followed by a larger M>=5.5 within the same window
    m4 = np.where(d["magnitude"].to_numpy() >= 4.0)[0]
    big = d[d["magnitude"] >= 5.5]
    bt = cKDTree(big[["x", "y"]].to_numpy())
    bx_t, bx_m = big["t"].to_numpy(), big["magnitude"].to_numpy()
    X, Y, T, Mg = (d[c].to_numpy() for c in ("x", "y", "t", "magnitude"))
    hits = 0
    for i in m4:
        jj = bt.query_ball_point([X[i], Y[i]], radius_km)
        if jj and np.any((bx_t[jj] > T[i]) & (bx_t[jj] <= T[i] + window_d) & (bx_m[jj] > Mg[i])):
            hits += 1
    frac = k / n if n else 0.0
    return {
        "id": "foreshocks", "verdict": _verdict(pval < 0.01 and frac > 2 * p_chance),
        "params": {"mc": mc, "radius_km": radius_km, "window_days": window_d, "mainshock_min_m": 5.5, "period": "2008+"},
        "n_mainshocks": n, "with_foreshock": k, "share": round(frac, 3), "share_by_chance": round(p_chance, 3),
        "gain": round(frac / p_chance, 1) if p_chance else None, "p_value": pval,
        "m4_events": int(len(m4)), "m4_followed_by_larger": int(hits), "m4_followed_share": round(hits / max(len(m4), 1), 4),
        "chart": {"kind": "bars", "items": [["observed", round(frac, 3)], ["chance", round(p_chance, 3)],
                                            ["m4_followed", round(hits / max(len(m4), 1), 4)]]},
    }


def _controls(d, n, t_min, rng, mmin=3.0):
    """Random control points: locations of past M>=3 events (active places), random times."""
    pool = d[(d["magnitude"] >= mmin)]
    idx = rng.choice(len(pool), n, replace=False)
    t = rng.uniform(t_min, d["t"].max() - 1, n)
    return pool["x"].to_numpy()[idx], pool["y"].to_numpy()[idx], t


def _b_pair(tree, ts, ms, x, y, t, radius_km):
    ii = tree.query_ball_point([x, y], radius_km)
    if not ii:
        return None
    tt, mm = ts[ii], ms[ii]
    a = mm[(tt >= t - 365) & (tt < t - 1)]
    b = mm[(tt >= t - 3 * 365) & (tt < t - 365)]
    if len(a) < 60 or len(b) < 60:
        return None
    mc = max(mc_maxc(a), mc_maxc(b), 2.0)
    ba, _, na = b_value(a, mc)
    bb, _, nb = b_value(b, mc)
    if not (np.isfinite(ba) and np.isfinite(bb)):
        return None
    return ba - bb


def b_value_change(d: pd.DataFrame, radius_km=30.0, n_control=300) -> dict:
    rng = np.random.default_rng(SEED + 1)
    t_min = (pd.Timestamp("2017-01-01", tz="UTC") - d["time"].min()).total_seconds() / DAY  # 3 yr of 2014+ data
    sel = d["time"] >= pd.Timestamp("2014-01-01", tz="UTC")
    ts, ms = d["t"].to_numpy()[sel], d["magnitude"].to_numpy()[sel]
    tree = cKDTree(d[["x", "y"]].to_numpy()[sel])
    M = _mainshocks(d, after_day=t_min)
    obs = [v for r in M.itertuples() if (v := _b_pair(tree, ts, ms, r.x, r.y, r.t, radius_km)) is not None]
    cx, cy, ct = _controls(d[sel], n_control, t_min, rng)
    ctl = [v for a, b, c in zip(cx, cy, ct) if (v := _b_pair(tree, ts, ms, a, b, c, radius_km)) is not None]
    p = float(stats.mannwhitneyu(obs, ctl, alternative="less").pvalue) if len(obs) >= 3 and len(ctl) >= 3 else 1.0
    return {
        "id": "b_value", "verdict": _verdict(p < 0.01, weak=p < 0.1),
        "params": {"radius_km": radius_km, "before": "-365..-1 d", "reference": "-3 yr..-1 yr", "period": "2014+ (Mc ~2)"},
        "n_mainshocks": len(obs), "n_controls": len(ctl),
        "median_db_mainshocks": round(float(np.median(obs)), 3) if obs else None,
        "median_db_controls": round(float(np.median(ctl)), 3) if ctl else None, "p_value": p,
        "chart": {"kind": "strip", "observed": [round(v, 3) for v in obs], "control": [round(v, 3) for v in ctl]},
    }


def after_only_background(t, x, y, m) -> np.ndarray:
    """Remove only aftershocks (events inside the GK window *after* a larger event). Classic GK also
    removes events before a mainshock, which would empty the pre-mainshock year and fake quiescence."""
    order = np.argsort(t, kind="stable")
    ts, xs, ys, ms = t[order], x[order], y[order], np.nan_to_num(m[order], nan=0.0)
    L, D = gk_windows(ms)
    after = np.zeros(len(ts), bool)
    for i in np.argsort(-ms, kind="stable"):
        if after[i]:
            continue
        hi = np.searchsorted(ts, ts[i] + D[i], "right")
        if hi - i <= 1:
            continue
        sl = slice(i + 1, hi)
        near = (np.hypot(xs[sl] - xs[i], ys[sl] - ys[i]) <= L[i]) & (ms[sl] <= ms[i])
        after[i + 1:hi] |= near
    out = np.empty(len(ts), bool)
    out[order] = ~after
    return out


def quiescence(d: pd.DataFrame, mc=2.0, radius_km=30.0, n_control=300) -> dict:
    rng = np.random.default_rng(SEED + 2)
    t_min = (pd.Timestamp("2018-01-01", tz="UTC") - d["time"].min()).total_seconds() / DAY
    bg = after_only_background(d["t"].to_numpy(), d["x"].to_numpy(), d["y"].to_numpy(), d["magnitude"].to_numpy())
    sel = (d["time"] >= pd.Timestamp("2014-01-01", tz="UTC")) & bg & (d["magnitude"] >= mc)
    ts = d["t"].to_numpy()[sel]
    tree = cKDTree(d[["x", "y"]].to_numpy()[sel])

    def ratio(x, y, t):
        tt = ts[tree.query_ball_point([x, y], radius_km)]
        a = ((tt >= t - 365) & (tt < t - 1)).sum()
        b = ((tt >= t - 4 * 365) & (tt < t - 365)).sum() / 3.0
        return np.log10((a + 1) / (b + 1)) if b >= 3 else None

    M = _mainshocks(d, after_day=t_min)
    obs = [v for r in M.itertuples() if (v := ratio(r.x, r.y, r.t)) is not None]
    cx, cy, ct = _controls(d[d["time"] >= pd.Timestamp("2014-01-01", tz="UTC")], n_control, t_min, rng)
    ctl = [v for a, b, c in zip(cx, cy, ct) if (v := ratio(a, b, c)) is not None]
    p = float(stats.mannwhitneyu(obs, ctl, alternative="less").pvalue) if len(obs) >= 3 and len(ctl) >= 3 else 1.0
    return {
        "id": "quiescence", "verdict": _verdict(p < 0.01, weak=p < 0.1),
        "params": {"mc": mc, "radius_km": radius_km, "declustered": "Gardner-Knopoff windows, aftershocks only", "period": "2014+"},
        "n_mainshocks": len(obs), "n_controls": len(ctl),
        "median_log_ratio_mainshocks": round(float(np.median(obs)), 3) if obs else None,
        "median_log_ratio_controls": round(float(np.median(ctl)), 3) if ctl else None, "p_value": p,
        "chart": {"kind": "strip", "observed": [round(float(v), 3) for v in obs], "control": [round(float(v), 3) for v in ctl]},
    }


def bath(d: pd.DataFrame, mmin=5.5) -> dict:
    M = _mainshocks(d, mmin)
    X, Y, T, Mg = (d[c].to_numpy() for c in ("x", "y", "t", "magnitude"))
    gaps, rows = [], []
    for r in M.itertuples():
        L, D = gk_windows(np.array([r.magnitude]))
        lo, hi = np.searchsorted(T, r.t, "right"), np.searchsorted(T, r.t + D[0], "right")
        near = np.hypot(X[lo:hi] - r.x, Y[lo:hi] - r.y) <= L[0]
        if near.any():
            dm = float(r.magnitude - Mg[lo:hi][near].max())
            gaps.append(dm)
            rows.append([str(r.time.date()), float(r.magnitude), round(dm, 2)])
    g = np.array(gaps)
    mean = float(g.mean()) if len(g) else float("nan")
    return {"id": "bath", "verdict": _verdict(len(g) >= 10 and abs(mean - 1.2) < 0.3),
            "n_mainshocks": int(len(g)), "mean_dm": round(mean, 2), "sd_dm": round(float(g.std(ddof=1)), 2) if len(g) > 1 else None,
            "expected": 1.2, "chart": {"kind": "hist", "values": [round(v, 2) for v in gaps], "ref": 1.2}, "rows": rows}


def _omori_mle(tt, T1, T2):
    def nll(q):
        logk, logc, p = q
        K, c = np.exp(logk), np.exp(logc)
        if abs(p - 1) < 1e-6:
            integ = K * (np.log(T2 + c) - np.log(T1 + c))
        else:
            integ = K * ((T2 + c) ** (1 - p) - (T1 + c) ** (1 - p)) / (1 - p)
        return -(np.log(K) * len(tt) - p * np.log(tt + c).sum() - integ)
    best = None
    for p0 in (0.9, 1.1, 1.3):
        r = optimize.minimize(nll, [np.log(len(tt)), np.log(0.05), p0], method="Nelder-Mead",
                              options={"maxiter": 4000, "xatol": 1e-6, "fatol": 1e-6})
        if best is None or r.fun < best.fun:
            best = r
    return float(best.x[2]), float(np.exp(best.x[1]))


def omori(df: pd.DataFrame, sequences: list[dict]) -> dict:
    rows = []
    for s in sequences:
        ms = s["mainshock"]
        t0 = pd.Timestamp(ms["time"])
        x0, y0 = ms["x_km"], ms["y_km"]
        R = s["window"]["radius_km"]
        mc = max((s.get("mc_after") or 2.5) + 0.3, 2.5)
        e = df[(df["time"] > t0) & (df["time"] <= t0 + pd.Timedelta(days=365)) & (df["magnitude"] >= mc)]
        ex, ey = to_xy(e["longitude"].to_numpy(float), e["latitude"].to_numpy(float))
        e = e[np.hypot(ex - x0, ey - y0) <= R]
        tt = (e["time"] - t0).dt.total_seconds().to_numpy() / DAY
        T1, T2 = 0.05, 365.0  # skip the first ~hour: catalogues miss events in the mainshock coda
        tt = tt[(tt >= T1) & (tt <= T2)]
        if len(tt) < 50:
            continue
        p, c = _omori_mle(tt, T1, T2)
        rows.append({"id": s["id"], "m": ms["magnitude"], "n": int(len(tt)), "mc": round(mc, 1), "p": round(p, 2), "c_days": round(c, 3)})
    ps = np.array([r["p"] for r in rows])
    holds = len(ps) >= 4 and np.all((ps > 0.6) & (ps < 1.6))
    return {"id": "omori", "verdict": _verdict(bool(holds)), "sequences": rows,
            "median_p": round(float(np.median(ps)), 2) if len(ps) else None,
            "chart": {"kind": "dots", "items": [[r["id"], r["p"]] for r in rows], "ref": 1.0}}


def naf_migration(gaps: dict, faults: list[dict], mmin=6.8, years=(1939, 1999)) -> dict:
    naf = [np.asarray(ln, float) for f in faults if (f.get("net_slip_rate_mm_yr") or 0) >= 10
           and (f.get("slip_type") or "").lower().startswith("dextral")
           for ln, ll in zip(f["lines"], f["lines_lonlat"]) if np.mean(np.asarray(ll)[:, 1]) > 39.3 and np.mean(np.asarray(ll)[:, 0]) < 40.6]
    pts = np.concatenate(naf) if naf else np.zeros((0, 2))
    tree = cKDTree(pts) if len(pts) else None
    ev = []
    for e in gaps["events"]:
        if e["mw"] >= mmin and years[0] <= e["year"] <= years[1] and tree is not None:
            if tree.query([e["x"], e["y"]])[0] <= 40 and 29.0 <= e["lon"] <= 40.6:  # main strand Erzincan-Izmit
                ev.append(e)
    ev.sort(key=lambda e: e["time"])
    yr = np.array([e["year"] + (pd.Timestamp(e["time"]).dayofyear - 1) / 365.25 for e in ev])
    lon = np.array([e["lon"] for e in ev])
    if len(ev) < 4:
        return {"id": "naf_migration", "verdict": "does_not_hold", "events": [], "n": len(ev)}
    rho = float(stats.spearmanr(yr, lon).statistic)
    rng = np.random.default_rng(SEED + 3)
    perm = np.array([stats.spearmanr(yr, rng.permutation(lon)).statistic for _ in range(5000)])
    p = float((perm <= rho).mean())
    west_steps = int((np.diff(lon) < 0).sum())
    return {"id": "naf_migration", "verdict": _verdict(p < 0.05 and rho < -0.5, weak=p < 0.2),
            "n": len(ev), "spearman_rho": round(rho, 2), "p_value_permutation": round(p, 4),
            "westward_steps": west_steps, "steps": int(len(ev) - 1),
            "events": [{"year": e["year"], "mw": e["mw"], "lon": e["lon"], "lat": e["lat"], "x": e["x"], "y": e["y"], "place": e["place"]} for e in ev],
            "chart": {"kind": "scatter", "points": [[round(float(a), 2), float(b), e["mw"]] for a, b, e in zip(yr, lon, ev)]}}


def clustering(usgs: pd.DataFrame, mmin=6.0, box=(35.8, 42.2, 26.0, 45.0)) -> dict:
    u = usgs[(usgs["mag"] >= mmin) & usgs["latitude"].between(box[0], box[1]) & usgs["longitude"].between(box[2], box[3])]
    u = u.sort_values("time")
    t = (u["time"] - u["time"].min()).dt.total_seconds().to_numpy() / DAY
    x, y = to_xy(u["longitude"].to_numpy(float), u["latitude"].to_numpy(float))
    mainm = gardner_knopoff(t, x, y, u["mag"].to_numpy(float))
    def cv(tt):
        dt = np.diff(np.sort(tt))
        return float(dt.std(ddof=1) / dt.mean()) if len(dt) > 2 else float("nan")
    cv_all, cv_dec = cv(t), cv(t[mainm])
    # Poisson reference: CV distribution for the same number of events, uniform in time
    rng = np.random.default_rng(SEED + 4)
    sim = np.array([cv(rng.uniform(0, t.max(), mainm.sum())) for _ in range(2000)])
    lo, hi = np.percentile(sim, [2.5, 97.5])
    years = u["time"].dt.year.to_numpy()
    counts = np.bincount(years - 1900, minlength=2027 - 1900)
    return {"id": "clustering", "verdict": _verdict(cv_all > hi),
            "n_all": int(len(t)), "n_declustered": int(mainm.sum()), "cv_all": round(cv_all, 2),
            "cv_declustered": round(cv_dec, 2), "poisson_cv_95": [round(float(lo), 2), round(float(hi), 2)],
            "declustered_is_poisson": bool(lo <= cv_dec <= hi),
            "chart": {"kind": "annual", "start": 1900, "counts": counts.tolist()}}


def gutenberg(d: pd.DataFrame, usgs: pd.DataFrame, box=(35.8, 42.2, 26.0, 45.0), mc=3.0) -> dict:
    s = d[d["latitude"].between(box[0], box[1]) & d["longitude"].between(box[2], box[3])]
    yrs = (s["time"].max() - s["time"].min()).total_seconds() / (365.25 * DAY)
    m = s["magnitude"].to_numpy()
    b, sb, n = b_value(m, mc)
    rate_mc = (m >= mc - 0.05).sum() / yrs
    pred = {k: rate_mc * 10 ** (-b * (k - mc)) for k in (6.0, 6.5, 7.0)}
    u = usgs[usgs["latitude"].between(box[0], box[1]) & usgs["longitude"].between(box[2], box[3])]
    uy = (pd.Timestamp("2026-12-20", tz="UTC") - pd.Timestamp("1900-01-01", tz="UTC")).total_seconds() / (365.25 * DAY)
    obs = {k: float((u["mag"] >= k).sum() / uy) for k in (6.0, 6.5, 7.0)}
    # binned frequency-magnitude for the chart
    edges = np.arange(mc, 7.01, 0.1)
    cum = [int((m >= e - 0.05).sum()) for e in edges]
    ratio = pred[7.0] / obs[7.0] if obs[7.0] else float("nan")
    return {"id": "gutenberg", "verdict": _verdict(0.5 <= ratio <= 2.0, weak=0.33 <= ratio <= 3.0),
            "b": round(b, 2), "b_sigma": round(sb, 3), "n": n, "mc": mc, "years_small": round(yrs, 1),
            "predicted_per_century": {str(k): round(v * 100, 1) for k, v in pred.items()},
            "observed_per_century": {str(k): round(v * 100, 1) for k, v in obs.items()},
            "chart": {"kind": "gr", "m": [round(float(e), 1) for e in edges], "annual_cum": [round(c / yrs, 3) for c in cum],
                      "observed_large": [[k, round(v, 4)] for k, v in obs.items()]}}


def build_patterns(df: pd.DataFrame, usgs: pd.DataFrame, sequences: list[dict], gaps: dict, faults: list[dict]) -> dict:
    d = prepare(df)
    out = [foreshocks(d), b_value_change(d), quiescence(d), bath(d), omori(df, sequences),
           naf_migration(gaps, faults), clustering(usgs), gutenberg(d, usgs)]
    return {"generated_for": "Türkiye 3D Seismic Atlas", "catalog_period": [str(d["time"].min().date()), str(d["time"].max().date())],
            "patterns": out,
            "note": ("Each pattern is tested against a random or physical baseline on this catalogue. A pattern that holds "
                     "statistically is not a prediction method: e.g. foreshocks are more common than chance before "
                     "mainshocks, yet almost all small events are not followed by a larger one.")}
