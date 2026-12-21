"""Short-term aftershock forecasts calibrated on Türkiye sequences (Reasenberg & Jones 1989/1994,
with the Bayesian sequence-specific update used by the USGS operational aftershock forecasts,
Page et al. 2016).

Rate of aftershocks with magnitude >= M at time t (days) after a mainshock of magnitude Mm:

    lambda(t, M) = k * 10^(b (Mm - M)) * (t + c)^-p,      k = 10^a

* b comes from the pooled aftershock magnitudes (Aki MLE).
* p, c and the distribution of the productivity k across sequences are fitted jointly by maximum
  likelihood: k ~ Gamma(alpha0, beta0) ("generic" prior), so the number of aftershocks above the
  completeness magnitude in a sequence is negative-binomial, and their times follow the Omori law.
* Sequence-specific update: after observing n aftershocks M >= Mc with exposure E (the integral of
  10^(b (Mm - Mc)) (t + c)^-p over the observed window), k | data ~ Gamma(alpha0 + n, beta0 + E).
* Probability of at least one M >= Mt in [T1, T2]:
      P = 1 - (beta / (beta + F))^alpha,   F = 10^(b (Mm - Mt)) * integral_T1^T2 (t + c)^-p dt
  (posterior-predictive, i.e. integrating the Poisson probability over the Gamma uncertainty).

Short-term incompleteness: right after a large mainshock small events are missing; we only count
events after t_min = 10^((Mm - 4.5 - Mc) / 0.75) days (Helmstetter et al. 2006), at least 0.01 day.

Small aftershocks in the update: the generic model (p, c, prior) is fitted on M >= 4, but the
sequence-specific update also counts M >= 3 aftershocks, with the time-dependent completeness
Mc(t) = max(3, Mm - 4.5 - 0.75 log10 t). M >= 3 counts are converted to the M >= 4 productivity with
the ratio N(>=3)/N(>=4) = 10^b_low measured in the 30 most recent sequences since 2000 (where M3 is
complete), and enter the posterior at half weight (small aftershocks cluster around each other, so they
are less independent than the Poisson model assumes). Why: a sequence with no M >= 4 for a day or two
used to drop to the bottom of the prior even when it was producing plenty of M3s (Van M5.7,
19 Dec 2026: 7-day P(M >= 5) fell from ~25 % to ~1 % in 39 hours, then an M5.3 came). In the
pseudo-prospective test the update with M >= 3 improves the log score, most in quiet sequences.
Guard: for mainshocks M >= 6.5, and for any sequence within 300 km and one year after an M >= 6.5,
the catalog misses many M3s for weeks (e.g. 2023 after Kahramanmaraş), so there only M >= 4 is counted.

Pseudo-prospective test: each sequence is forecast with parameters fitted only on sequences whose
mainshock came before it. Forecasts are made 1 day and 7 days after the mainshock for the following
7 days and compared with what happened. These are probabilities, not predictions.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import optimize
from scipy.special import gammaln

from ..geo.projection import to_xy
from .seismic_gaps import srl_km

DAY = 86400.0
MC = 4.0            # completeness used for counting aftershocks (conservative over 1990-2026; b stable above it)
MC_LOW = 3.0        # small aftershocks also used in the sequence update (complete since ~2000)
LOW_WEIGHT = 0.5    # weight of the M >= MC_LOW counts in the posterior
LOW_FROM_YEAR = 2000
LOW_WINDOW = 30     # recent sequences used for the M3/M4 ratio
T_FLOOR = 0.01      # days; nothing is counted in the first ~15 minutes
OVERLOAD_MAG, OVERLOAD_KM, OVERLOAD_DAYS = 6.5, 300.0, 365.0  # where M3 counts are not trusted
MAIN_MIN = 5.0      # mainshocks used for calibration
FIT_DAYS = 30.0     # aftershocks counted for the fit
BOX = (35.5, 42.5, 25.5, 45.5)
CALIFORNIA = {"a": -1.67, "b": 0.91, "p": 1.08, "c": 0.05}  # Reasenberg & Jones (1989) generic


def radius_km(mm: float) -> float:
    """Aftershock zone: one Wells & Coppersmith rupture length around the epicentre, at least 20 km."""
    return max(20.0, srl_km(mm))


def t_min(mm: float, mc: float = MC) -> float:
    return float(np.clip(10 ** ((mm - 4.5 - mc) / 0.75), 0.01, 3.0))


def omori_int(t1, t2, p: float, c: float):
    t1, t2 = np.asarray(t1, float), np.asarray(t2, float)
    if abs(p - 1) < 1e-9:
        return np.log(t2 + c) - np.log(t1 + c)
    return ((t2 + c) ** (1 - p) - (t1 + c) ** (1 - p)) / (1 - p)


def find_sequences(df: pd.DataFrame, mmin: float = MAIN_MIN, start: str = "1990-01-01",
                   days: float = FIT_DAYS, mc: float = MC_LOW) -> list[dict]:
    """Mainshocks M >= mmin with no larger (or equal) event within 30 days before them in their zone,
    and the M >= mc events that followed within `days` and one rupture length."""
    d = df[(df["time"] >= pd.Timestamp(start, tz="UTC")) & df["magnitude"].notna()].copy()
    d = d[(d.latitude.between(BOX[0], BOX[1])) & (d.longitude.between(BOX[2], BOX[3]))]
    d = d.sort_values("time").reset_index(drop=True)
    x, y = to_xy(d["longitude"].to_numpy(float), d["latitude"].to_numpy(float))
    t = (d["time"] - pd.Timestamp("1970-01-01", tz="UTC")).dt.total_seconds().to_numpy() / DAY
    m = d["magnitude"].to_numpy(float)
    big = np.where(m >= mmin)[0]
    huge = np.where(m >= OVERLOAD_MAG)[0]
    seqs = []
    for i in big:
        r = radius_km(m[i])
        near = (np.hypot(x - x[i], y - y[i]) <= r)
        before = near & (t < t[i]) & (t >= t[i] - 30) & (m >= m[i])
        if before.any():
            continue  # it is an aftershock (or a doublet partner) of an earlier event
        win = near & (t > t[i]) & (t <= t[i] + days)
        later_bigger = win & (m > m[i])
        if later_bigger.any():
            continue  # a foreshock: the sequence belongs to the larger event
        sel = win & (m >= mc)
        seqs.append({
            "id": str(d.at[i, "event_id"]), "time": d.at[i, "time"], "t0": float(t[i]),
            "lat": float(d.at[i, "latitude"]), "lon": float(d.at[i, "longitude"]), "mag": float(m[i]),
            "radius_km": r, "tt": t[sel] - t[i], "mm": m[sel],
            "overload": bool(m[i] >= OVERLOAD_MAG or (
                (t[huge] < t[i]) & (t[huge] >= t[i] - OVERLOAD_DAYS)
                & (np.hypot(x[huge] - x[i], y[huge] - y[i]) <= OVERLOAD_KM)).any()),
        })
    return seqs


def mc_t(mm: float, t, base: float = MC_LOW):
    """Time-dependent completeness after a mainshock (Helmstetter et al. 2006), not below `base`."""
    return np.maximum(base, mm - 4.5 - 0.75 * np.log10(np.maximum(np.asarray(t, float), 1e-6)))


def low_exposure(params: dict, mm: float, T: float, base: float = MC_LOW) -> float:
    """Integral over [T_FLOOR, T] of the expected rate of counted events (M >= Mc(t)) per unit M>=4
    productivity: 10^(b (Mm - 4)) * N(>=Mc(t))/N(>=4) * (t + c)^-p."""
    if T <= T_FLOOR:
        return 0.0
    g = np.geomspace(T_FLOOR, T, 400)
    m = mc_t(mm, g, base)
    ratio = np.where(m < MC, 10 ** (params["b_low"] * (MC - m)), 10 ** (-params["b"] * (m - MC)))
    y = 10 ** (params["b"] * (mm - MC)) * ratio * (g + params["c"]) ** -params["p"]
    return float(np.sum((y[1:] + y[:-1]) * np.diff(g)) / 2)


def low_count(mm: float, tt: np.ndarray, mags: np.ndarray, T: float, base: float = MC_LOW) -> int:
    tt, mags = np.asarray(tt, float), np.asarray(mags, float)
    return int(((tt >= T_FLOOR) & (tt <= T) & (mags >= mc_t(mm, tt, base) - 1e-9)).sum())


def fit_b_low(seqs: list[dict], base: float = MC_LOW) -> float | None:
    """log10 N(>=3)/N(>=4) among aftershocks of the most recent sequences where M3 is complete."""
    rec = [s for s in sorted(seqs, key=lambda q: q["t0"]) if s["time"].year >= LOW_FROM_YEAR][-LOW_WINDOW:]
    if len(rec) < 10:
        return None
    n3 = n4 = 0
    for s in rec:
        w = (s["tt"] >= t_min(s["mag"], base)) & (s["tt"] <= FIT_DAYS)
        n3 += int((w & (s["mm"] >= base)).sum())
        n4 += int((w & (s["mm"] >= MC)).sum())
    return float(np.log10(n3 / n4)) if n3 and n4 else None


def b_mle(mags: np.ndarray, mc: float = MC, dm: float = 0.1) -> float:
    mags = mags[mags >= mc - dm / 2]
    return float(np.log10(np.e) / (mags.mean() - (mc - dm / 2)))


def _seq_arrays(seqs, b, mc, days):
    """Per sequence: observed times after t_min, count n, the magnitude factor and the window."""
    out = []
    for s in seqs:
        tm = t_min(s["mag"], mc)
        tt = s["tt"][(s["tt"] >= tm) & (s["mm"] >= mc)]
        out.append((tt, len(tt), 10 ** (b * (s["mag"] - mc)), tm, days))
    return out


def fit_generic(seqs: list[dict], b: float, mc: float = MC, days: float = FIT_DAYS) -> dict:
    """Joint MLE of p, c and the Gamma(alpha0, beta0) productivity prior."""
    arr = _seq_arrays(seqs, b, mc, days)

    def nll(q):
        p, logc, loga, logb = q
        c, al, be = np.exp(logc), np.exp(loga), np.exp(logb)
        if not (0.5 < p < 2.0) or not (1e-4 < c < 2.0):
            return 1e12
        ll = 0.0
        for tt, n, f, tm, T in arr:
            integ = float(omori_int(tm, T, p, c))
            E = f * integ
            # negative-binomial marginal of the count with exposure E
            ll += gammaln(al + n) - gammaln(al) - gammaln(n + 1) + al * np.log(be / (be + E)) + n * np.log(E / (be + E))
            # Omori time density of the observed events
            if n:
                ll += float((-p * np.log(tt + c)).sum()) - n * np.log(integ)
        return -ll

    best = None
    for p0 in (0.9, 1.1):
        for c0 in (0.01, 0.1):
            r = optimize.minimize(nll, [p0, np.log(c0), 0.0, np.log(100.0)], method="Nelder-Mead",
                                  options={"maxiter": 6000, "xatol": 1e-5, "fatol": 1e-5})
            if best is None or r.fun < best.fun:
                best = r
    p, c, al, be = best.x[0], np.exp(best.x[1]), np.exp(best.x[2]), np.exp(best.x[3])
    k_mean = al / be
    return {"b": float(b), "p": float(p), "c": float(c), "alpha0": float(al), "beta0": float(be),
            "a_mean": float(np.log10(k_mean)), "a_sd": float(np.sqrt(np.log(1 + 1 / al)) / np.log(10)),
            "mc": mc, "n_sequences": len(seqs), "nll": float(best.fun)}


def posterior(params: dict, mm: float, tt_obs: np.ndarray, mags_obs: np.ndarray, T: float,
              use_low: bool = True) -> tuple[float, float]:
    """Gamma posterior (alpha, beta) of the productivity after observing the sequence up to T days.
    With params["b_low"] the update counts M >= 3 (time-dependent completeness) at weight `w_low`;
    otherwise (or with use_low=False, see the overload guard) only M >= mc after t_min."""
    if use_low and params.get("b_low") is not None:
        w = params.get("w_low", LOW_WEIGHT)
        n = low_count(mm, tt_obs, mags_obs, T, params.get("mc_low", MC_LOW))
        E = low_exposure(params, mm, T, params.get("mc_low", MC_LOW))
        return params["alpha0"] + w * n, params["beta0"] + w * E
    mc, b, p, c = params["mc"], params["b"], params["p"], params["c"]
    tm = t_min(mm, mc)
    if T <= tm:
        return params["alpha0"], params["beta0"]
    n = int(((tt_obs >= tm) & (tt_obs <= T) & (mags_obs >= mc)).sum())
    E = 10 ** (b * (mm - mc)) * float(omori_int(tm, T, p, c))
    return params["alpha0"] + n, params["beta0"] + E


def prob_at_least_one(alpha: float, beta: float, params: dict, mm: float, mt: float, t1: float, t2: float) -> float:
    F = 10 ** (params["b"] * (mm - mt)) * float(omori_int(t1, t2, params["p"], params["c"]))
    return float(1 - (beta / (beta + F)) ** alpha)


def expected_number(alpha, beta, params, mm, mt, t1, t2) -> float:
    return float(alpha / beta * 10 ** (params["b"] * (mm - mt)) * omori_int(t1, t2, params["p"], params["c"]))


def rj_prob(rj: dict, mm, mt, t1, t2) -> float:
    n = 10 ** (rj["a"] + rj["b"] * (mm - mt)) * float(omori_int(t1, t2, rj["p"], rj["c"]))
    return float(1 - np.exp(-n))


def pseudo_prospective(seqs: list[dict], b: float, mc: float = MC, min_train: int = 12,
                       targets=(4.0, 5.0), starts=(1.0, 7.0), span: float = 7.0) -> dict:
    """Forecast each sequence with parameters fitted only on earlier sequences."""
    seqs = sorted(seqs, key=lambda s: s["t0"])
    rows = []
    cache = {}
    for j, s in enumerate(seqs):
        train = [q for q in seqs[:j] if q["t0"] + FIT_DAYS < s["t0"]]
        if len(train) < min_train:
            continue
        key = len(train)
        if key not in cache:
            cache[key] = {**fit_generic(train, b, mc), "b_low": fit_b_low(train), "mc_low": MC_LOW, "w_low": LOW_WEIGHT}
        prm = cache[key]
        prm4 = {k: v for k, v in prm.items() if k != "b_low"}
        for T in starts:
            al, be = posterior(prm, s["mag"], s["tt"], s["mm"], T, use_low=not s.get("overload"))
            al4, be4 = posterior(prm4, s["mag"], s["tt"], s["mm"], T)
            quiet = int(((s["tt"] >= t_min(s["mag"], mc)) & (s["tt"] <= T) & (s["mm"] >= mc)).sum()) == 0
            for mt in targets:
                obs = int(((s["tt"] > T) & (s["tt"] <= T + span) & (s["mm"] >= mt)).sum())
                rows.append({
                    "seq": s["id"], "year": int(s["time"].year), "mag": s["mag"], "T": T, "mt": mt, "obs": obs,
                    "hit": int(obs > 0), "quiet": quiet,
                    "p_bayes": prob_at_least_one(al, be, prm, s["mag"], mt, T, T + span),
                    "p_bayes_m4": prob_at_least_one(al4, be4, prm, s["mag"], mt, T, T + span),
                    "p_generic": prob_at_least_one(prm["alpha0"], prm["beta0"], prm, s["mag"], mt, T, T + span),
                    "p_california": rj_prob(CALIFORNIA, s["mag"], mt, T, T + span),
                    "n_bayes": expected_number(al, be, prm, s["mag"], mt, T, T + span),
                })
    df = pd.DataFrame(rows)
    out = {"n_forecasts": int(len(df)), "groups": []}
    if df.empty:
        return out
    clim = {}
    models = ("p_bayes", "p_bayes_m4", "p_generic", "p_california")
    out["quiet"] = []
    for (T, mt), g in df[df["quiet"] == 1].groupby(["T", "mt"]):
        q = {"T": float(T), "mt": float(mt), "n": int(len(g)), "observed": int(g["hit"].sum())}
        for model in models:
            pr = g[model].clip(1e-4, 1 - 1e-4)
            q[model] = {"expected": float(pr.sum()),
                        "log_score": float((g["hit"] * np.log(pr) + (1 - g["hit"]) * np.log(1 - pr)).sum())}
        out["quiet"].append(q)
    for (T, mt), g in df.groupby(["T", "mt"]):
        base = g["hit"].mean()  # climatological frequency (in-sample, a generous reference)
        clim[(T, mt)] = base
        grp = {"T": float(T), "mt": float(mt), "n": int(len(g)), "observed": int(g["hit"].sum()),
               "observed_rate": float(base)}
        for model in models:
            pr = g[model].clip(1e-4, 1 - 1e-4)
            brier = float(((pr - g["hit"]) ** 2).mean())
            brier_ref = float(((base - g["hit"]) ** 2).mean())
            logs = float((g["hit"] * np.log(pr) + (1 - g["hit"]) * np.log(1 - pr)).mean())
            grp[model] = {"expected": float(pr.sum()), "brier": brier,
                          "bss": float(1 - brier / brier_ref) if brier_ref > 0 else None, "log_score": logs}
        grp["reliability"] = _reliability(g["p_bayes"].to_numpy(), g["hit"].to_numpy())
        out["groups"].append(grp)
    out["rows"] = df.round(4).to_dict(orient="records")
    return out


def _reliability(p: np.ndarray, hit: np.ndarray, edges=(0, 0.05, 0.15, 0.35, 0.65, 1.0)) -> list[dict]:
    res = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        sel = (p >= lo) & (p < hi if hi < 1 else p <= hi)
        if sel.sum():
            res.append({"lo": lo, "hi": hi, "n": int(sel.sum()), "mean_p": float(p[sel].mean()),
                        "freq": float(hit[sel].mean())})
    return res


def _recent_big(df: pd.DataFrame) -> list[dict]:
    d = df[(df["magnitude"] >= OVERLOAD_MAG) & (df["time"] >= df["time"].max() - pd.Timedelta(days=OVERLOAD_DAYS))]
    d = d[(d.latitude.between(BOX[0] - 3, BOX[1] + 3)) & (d.longitude.between(BOX[2] - 3, BOX[3] + 3))]
    return [{"t": int(r.time.timestamp() * 1000), "lat": round(float(r.latitude), 3), "lon": round(float(r.longitude), 3),
             "mag": round(float(r.magnitude), 1)} for r in d.itertuples()]


def build_aftershock(df: pd.DataFrame) -> dict:
    seqs = find_sequences(df)
    pooled = np.concatenate([s["mm"][(s["tt"] >= t_min(s["mag"])) & (s["mm"] >= MC)] for s in seqs])
    b = b_mle(pooled)
    params = {**fit_generic(seqs, b), "b_low": fit_b_low(seqs), "mc_low": MC_LOW, "w_low": LOW_WEIGHT}
    test = pseudo_prospective(seqs, b, starts=(1.0, 1.625, 7.0))
    # past examples: the pseudo-prospective forecast (made with earlier sequences only) where it exists
    prosp = {(r["seq"], r["T"], r["mt"]): r["p_bayes"] for r in test.get("rows", [])}
    examples = []
    for s in sorted(seqs, key=lambda q: -q["mag"])[:12]:
        al, be = posterior(params, s["mag"], s["tt"], s["mm"], 1.0, use_low=not s["overload"])
        pp = prosp.get((s["id"], 1.0, 5.0))
        examples.append({
            "prospective": pp is not None,
            "id": s["id"], "date": s["time"].strftime("%Y-%m-%d"), "mag": round(s["mag"], 1),
            "lat": round(s["lat"], 3), "lon": round(s["lon"], 3),
            "p5_day1": round(pp if pp is not None else prob_at_least_one(al, be, params, s["mag"], 5.0, 1, 8), 4),
            "obs5_day1": int(((s["tt"] > 1) & (s["tt"] <= 8) & (s["mm"] >= 5)).sum()),
        })
    return {
        "model": "Reasenberg-Jones + Bayesian sequence update (Page et al. 2016), calibrated on Türkiye",
        "params": params, "california": CALIFORNIA, "mc": MC, "main_min": MAIN_MIN, "fit_days": FIT_DAYS,
        "n_sequences": len(seqs), "test": {k: v for k, v in test.items() if k != "rows"},
        "test_rows": test.get("rows", []), "examples": examples,
        "radius": "max(20 km, Wells & Coppersmith 1994 rupture length)",
        # recent M>=6.5 events: the live client skips the M3 counts near them (catalog overload guard)
        "overload": {"mag": OVERLOAD_MAG, "km": OVERLOAD_KM, "days": OVERLOAD_DAYS, "events": _recent_big(df)},
    }
