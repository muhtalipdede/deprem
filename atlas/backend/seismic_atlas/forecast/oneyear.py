"""One-year probabilistic earthquake forecast for Türkiye and surroundings, with pseudo-prospective tests.

Expected number of events in each 10 km cell over the forecast year:
    lambda(cell) = R_bg * S(cell) + sum_parents ETAS_term(cell)
  * S: spatial density, a mix of
      - smoothed seismicity: Gaussian kernel (H_KM) over declustered (Gardner-Knopoff) M>=3 events
        since 2008 (completeness ~3 for the whole period), and
      - fault model: GEM traces sampled every 2 km, weighted by slip rate x seismogenic width
        (moment-rate proxy), Gaussian-smoothed; optionally x slip deficit (seismic_gaps);
  * R_bg: background (declustered) rate of M>=Mt events in the region;
  * ETAS_term: Reasenberg & Jones (1989) generic sequence rate of M>=Mt events after each declustered
    M>=5 parent, lambda(t) = 10^(a + b(Mp - Mt)) (t + c)^-p per day, integrated over the forecast
    window, spread with a Gaussian of sigma = max(10 km, half the Wells & Coppersmith rupture length).
    Parent-level generic parameters already include secondary aftershocks.

Pseudo-prospective test: for each year Y, every ingredient uses only data before Y; the forecast of
M>=5 counts per cell is scored with the Poisson log-likelihood on the events of year Y. Information gain
per event is reported against a spatially uniform model with the same total.

Large magnitudes: region totals for M>=6 and M>=7 come from the observed USGS rate since 1900
(Gamma posterior for the uncertainty), not from a Gutenberg-Richter extrapolation, which under-predicts
M>=7 here by ~3x (see patterns). The ETAS term is computed for each threshold directly.

Probabilities: P(at least one) = 1 - exp(-Lambda). These are probabilities, not predictions.
"""
from __future__ import annotations

from datetime import datetime, timezone

import numpy as np
import pandas as pd
from scipy import stats
from scipy.ndimage import gaussian_filter
from scipy.special import gammaln

from ..catalog.decluster import gardner_knopoff
from ..geo.projection import to_lonlat, to_xy
from .seismic_gaps import seismic_gaps, srl_km

BOX = (35.8, 42.2, 26.0, 45.0)  # lat min/max, lon min/max
CELL_KM = 10.0
H_KM = 20.0
RJ = {"a": -1.67, "b": 0.91, "p": 1.08, "c": 0.05}  # Reasenberg & Jones (1989) generic
DAY = 86400.0


class Grid:
    def __init__(self, box=BOX, cell=CELL_KM):
        lats = np.linspace(box[0], box[1], 60)
        lons = np.linspace(box[2], box[3], 60)
        LO, LA = np.meshgrid(lons, lats)
        x, y = to_xy(LO.ravel(), LA.ravel())
        self.x0, self.y0 = np.floor(x.min() / cell) * cell, np.floor(y.min() / cell) * cell
        self.nx = int(np.ceil((x.max() - self.x0) / cell)) + 1
        self.ny = int(np.ceil((y.max() - self.y0) / cell)) + 1
        self.cell = cell
        gx = self.x0 + (np.arange(self.nx) + 0.5) * cell
        gy = self.y0 + (np.arange(self.ny) + 0.5) * cell
        self.X, self.Y = np.meshgrid(gx, gy)
        lon, lat = to_lonlat(self.X.ravel(), self.Y.ravel())
        self.lon, self.lat = lon.reshape(self.X.shape), lat.reshape(self.X.shape)
        self.mask = (self.lat >= box[0]) & (self.lat <= box[1]) & (self.lon >= box[2]) & (self.lon <= box[3])

    def index(self, x, y):
        i = np.floor((np.asarray(y) - self.y0) / self.cell).astype(int)
        j = np.floor((np.asarray(x) - self.x0) / self.cell).astype(int)
        ok = (i >= 0) & (i < self.ny) & (j >= 0) & (j < self.nx)
        ok[ok] &= self.mask[i[ok], j[ok]]
        return i, j, ok

    def hist(self, x, y, w=None):
        i, j, ok = self.index(x, y)
        h = np.zeros((self.ny, self.nx))
        np.add.at(h, (i[ok], j[ok]), 1.0 if w is None else np.asarray(w, float)[ok])
        return h

    def normalize(self, h):
        h = np.where(self.mask, h, 0.0)
        s = h.sum()
        return h / s if s > 0 else np.where(self.mask, 1.0, 0.0) / self.mask.sum()


def in_box(df, lat="latitude", lon="longitude"):
    return df[df[lat].between(BOX[0], BOX[1]) & df[lon].between(BOX[2], BOX[3])]


def seismicity_density(g: Grid, ev: pd.DataFrame, h_km=H_KM, floor=0.02):
    h = gaussian_filter(g.hist(ev["x"].to_numpy(), ev["y"].to_numpy()), h_km / g.cell, mode="constant")
    s = g.normalize(h)
    return g.normalize((1 - floor) * s + floor * g.normalize(np.ones_like(s)))


def fault_density(g: Grid, faults: list[dict], deficit: dict | None = None, h_km=10.0, floor=0.02):
    xs, ys, ws = [], [], []
    for f in faults:
        rate = f.get("net_slip_rate_mm_yr")
        if rate is None or not np.isfinite(rate) or (f.get("slip_type") or "").startswith("Subduction"):
            continue
        width = max((f.get("lower_seis_depth_km") or 15.0) - (f.get("upper_seis_depth_km") or 0.0), 5.0)
        for ln in f["lines"]:
            p = np.asarray(ln, float)
            seg = np.hypot(*np.diff(p, axis=0).T)
            s = np.r_[0, np.cumsum(seg)]
            if s[-1] < 1:
                continue
            q = np.arange(0, s[-1], 2.0)
            xs.append(np.interp(q, s, p[:, 0])); ys.append(np.interp(q, s, p[:, 1]))
            ws.append(np.full(len(q), rate * width * 2.0))
    x, y, w = np.concatenate(xs), np.concatenate(ys), np.concatenate(ws)
    if deficit is not None:
        # multiply by slip deficit (m) relative to its regional mean, capped, on the nearest gap point
        from scipy.spatial import cKDTree
        t = cKDTree(deficit["xy"])
        d, k = t.query(np.c_[x, y])
        dm = np.where(d < 6, deficit["deficit"][k], np.nan)
        rel = np.where(np.isfinite(dm), dm / np.nanmean(deficit["deficit"]), 1.0)
        w = w * np.clip(rel, 0.25, 4.0)
    h = gaussian_filter(g.hist(x, y, w), h_km / g.cell, mode="constant")
    s = g.normalize(h)
    return g.normalize((1 - floor) * s + floor * g.normalize(np.ones_like(s)))


def omori_integral(t1, t2, p=RJ["p"], c=RJ["c"]):
    t1, t2 = np.maximum(t1, 0), np.maximum(t2, 0)
    if abs(p - 1) < 1e-9:
        return np.log((t2 + c) / (t1 + c))
    return ((t2 + c) ** (1 - p) - (t1 + c) ** (1 - p)) / (1 - p)


def etas_term(g: Grid, parents: pd.DataFrame, t_start: pd.Timestamp, t_end: pd.Timestamp, mt: float):
    """Expected M>=mt events in [t_start, t_end) triggered by the parents (declustered M>=5 before t_start)."""
    lam = np.zeros((g.ny, g.nx))
    total = 0.0
    for r in parents.itertuples():
        t1 = (t_start - r.time).total_seconds() / DAY
        t2 = (t_end - r.time).total_seconds() / DAY
        if t2 <= 0:
            continue
        n = 10 ** (RJ["a"] + RJ["b"] * (r.magnitude - mt)) * omori_integral(t1, t2)
        if n < 1e-6:
            continue
        sig = max(10.0, srl_km(r.magnitude) / 2)
        k = np.exp(-((g.X - r.x) ** 2 + (g.Y - r.y) ** 2) / (2 * sig ** 2))
        k = np.where(g.mask, k, 0)
        if k.sum() == 0:
            continue
        lam += n * k / k.sum()
        total += n
    return lam, total


def poisson_ll(lam, obs):
    lam = np.maximum(lam, 1e-12)
    return float((-lam + obs * np.log(lam) - gammaln(obs + 1)).sum())


def prepare_catalog(df: pd.DataFrame) -> pd.DataFrame:
    d = df[(df["time"] >= pd.Timestamp("2008-01-01", tz="UTC")) & df["magnitude"].notna()].copy()
    d = in_box(d)
    d["x"], d["y"] = to_xy(d["longitude"].to_numpy(float), d["latitude"].to_numpy(float))
    d = d.sort_values("time").reset_index(drop=True)
    t = (d["time"] - d["time"].min()).dt.total_seconds().to_numpy() / DAY
    d["main"] = gardner_knopoff(t, d["x"].to_numpy(), d["y"].to_numpy(), d["magnitude"].to_numpy())
    return d


def _deficit_at(faults, usgs, stories, ref):
    gp = seismic_gaps(faults, usgs[usgs["time"] < ref], [s for s in stories if s["time"] < ref], None, ref.to_pydatetime())
    xy = np.concatenate([np.asarray(f["xy"]) for f in gp["faults"]])
    de = np.concatenate([np.asarray(f["deficit_m"]) for f in gp["faults"]])
    return {"xy": xy, "deficit": de}


def model_variants(g, d, faults, usgs, stories, start: pd.Timestamp, end: pd.Timestamp, mt: float, with_deficit=True):
    """All variants for one window, each using data strictly before `start`."""
    past = d[d["time"] < start]
    yrs = (start - pd.Timestamp("2008-01-01", tz="UTC")).total_seconds() / (365.25 * DAY)
    span = (end - start).total_seconds() / (365.25 * DAY)
    big = past[past["magnitude"] >= mt]
    r_all = len(big) / yrs * span
    r_bg = big["main"].sum() / yrs * span
    seis = seismicity_density(g, past[(past["magnitude"] >= 3.0) & past["main"]])
    flt = fault_density(g, faults)
    uni = g.normalize(np.ones((g.ny, g.nx)))
    parents = past[past["main"] & (past["magnitude"] >= 5.0)]
    et, et_tot = etas_term(g, parents, start, end, mt)
    v = {
        "uniform": r_all * uni,
        "seismicity": r_all * seis,
        "faults": r_all * flt,
        "hybrid": r_all * (0.5 * seis + 0.5 * flt),
        "seismicity_etas": r_bg * seis + et,
        "hybrid_etas": r_bg * (0.5 * seis + 0.5 * flt) + et,
    }
    if with_deficit:
        dfc = _deficit_at(faults, usgs, stories, start)
        v["hybrid_etas_deficit"] = r_bg * (0.5 * seis + 0.5 * fault_density(g, faults, dfc)) + et
    return v, {"r_all": r_all, "r_bg": r_bg, "etas_total": et_tot}


def pseudo_prospective(d, faults, usgs, stories, years=range(2014, 2027), mt=5.0):
    g = Grid()
    rows = []
    for Y in years:
        s, e = pd.Timestamp(f"{Y}-01-01", tz="UTC"), pd.Timestamp(f"{Y + 1}-01-01", tz="UTC")
        e = min(e, d["time"].max() + pd.Timedelta(seconds=1))
        v, info = model_variants(g, d, faults, usgs, stories, s, e, mt)
        tgt = d[(d["time"] >= s) & (d["time"] < e) & (d["magnitude"] >= mt)]
        obs = g.hist(tgt["x"].to_numpy(), tgt["y"].to_numpy())
        n = int(obs.sum())
        ll = {k: poisson_ll(lam, obs) for k, lam in v.items()}
        # declustered targets: one event per sequence, so a single big sequence cannot dominate the score.
        # The models are rescaled to the declustered total so only the spatial skill is compared.
        tm = tgt[tgt["main"]]
        obs_m = g.hist(tm["x"].to_numpy(), tm["y"].to_numpy())
        ll_m = {k: poisson_ll(lam * info["r_bg"] / max(lam.sum(), 1e-9), obs_m) for k, lam in v.items()}
        rows.append({"year": Y, "n": n, "n_declustered": int(obs_m.sum()), "expected": {k: round(float(l.sum()), 2) for k, l in v.items()},
                     "ll": {k: round(x, 2) for k, x in ll.items()}, "ll_declustered": {k: round(x, 2) for k, x in ll_m.items()},
                     "etas_total": round(info["etas_total"], 2)})
    names = list(rows[0]["ll"].keys())
    N = sum(r["n"] for r in rows)
    ig = {k: round(sum(r["ll"][k] - r["ll"]["uniform"] for r in rows) / max(N, 1), 3) for k in names}
    Nm = sum(r["n_declustered"] for r in rows)
    ig_m = {k: round(sum(r["ll_declustered"][k] - r["ll_declustered"]["uniform"] for r in rows) / max(Nm, 1), 3) for k in names}
    # per-year gain of hybrid_etas over seismicity alone, to see whether clustering helps consistently
    wins = {k: int(sum(r["ll"][k] > r["ll"]["seismicity"] for r in rows)) for k in names}
    # Poisson N-test per model: share of years where the observed count is inside the 95% interval
    ntest = {k: round(float(np.mean([stats.poisson.ppf(0.025, r["expected"][k]) <= r["n"] <= stats.poisson.ppf(0.975, r["expected"][k]) for r in rows])), 2) for k in names}
    return {"target_m": mt, "years": [rows[0]["year"], rows[-1]["year"]], "n_target_events": N, "per_year": rows,
            "info_gain_per_event_vs_uniform": ig, "n_target_declustered": Nm, "info_gain_declustered_vs_uniform": ig_m, "years_better_than_seismicity": wins, "n_test_pass_share": ntest}


def _gamma_rate(n, years, q):
    return stats.gamma.ppf(q, n + 0.5, scale=1 / years)  # Jeffreys prior


def forecast(d, faults, usgs, stories, best: str, start="2027-01-01", end="2028-01-01", places=None):
    g = Grid()
    s, e = pd.Timestamp(start, tz="UTC"), pd.Timestamp(end, tz="UTC")
    u = in_box(usgs)
    uy = (s - pd.Timestamp("1900-01-01", tz="UTC")).total_seconds() / (365.25 * DAY)
    use_deficit = best.endswith("deficit")
    seis = seismicity_density(g, d[(d["magnitude"] >= 3.0) & d["main"] & (d["time"] < s)])
    flt = fault_density(g, faults, _deficit_at(faults, usgs, stories, s) if use_deficit else None)
    spatial = 0.5 * seis + 0.5 * flt if best.startswith("hybrid") else (seis if best == "seismicity" else flt)
    # spatial alternatives for the uncertainty band
    bg_ev = d[(d["magnitude"] >= 3.0) & d["main"] & (d["time"] < s)]
    alts = [seismicity_density(g, bg_ev, 12.0), seismicity_density(g, bg_ev, 35.0), 0.7 * seis + 0.3 * flt]
    parents = d[d["main"] & (d["magnitude"] >= 5.0) & (d["time"] < s)]
    out = {}
    for mt in (6.0, 7.0):
        n_obs = int((u["mag"] >= mt).sum())
        # declustered USGS rate as background; ETAS adds the current clustering explicitly
        uu = u.sort_values("time")
        tt = (uu["time"] - uu["time"].min()).dt.total_seconds().to_numpy() / DAY
        ux, uy_ = to_xy(uu["longitude"].to_numpy(float), uu["latitude"].to_numpy(float))
        main = gardner_knopoff(tt, ux, uy_, uu["mag"].to_numpy(float))
        n_bg = int(((uu["mag"] >= mt) & main).sum())
        r_bg = n_bg / uy
        r_lo, r_hi = _gamma_rate(n_bg, uy, 0.05), _gamma_rate(n_bg, uy, 0.95)
        et, et_tot = etas_term(g, parents, s, e, mt) if best.endswith("etas") or "etas" in best else (np.zeros_like(spatial), 0.0)
        lam = r_bg * spatial + et
        lam_lo = np.minimum.reduce([r_lo * a + et for a in [spatial] + alts])
        lam_hi = np.maximum.reduce([r_hi * a + et for a in [spatial] + alts])
        out[str(mt)] = {"lam": lam, "lo": lam_lo, "hi": lam_hi, "r_bg": r_bg, "r_bg_90": [float(r_lo), float(r_hi)],
                        "n_usgs_total": n_obs, "n_usgs_declustered": n_bg, "etas_total": et_tot,
                        "p_region": float(1 - np.exp(-lam.sum())), "p_region_90": [float(1 - np.exp(-lam_lo.sum())), float(1 - np.exp(-lam_hi.sum()))]}
    regions = top_regions(g, out, places)
    # same probabilities under the fault-based spatial model (slip rate x width, x slip deficit):
    # it loses to smoothed seismicity for M>=5 in the test, but large ruptures follow major faults
    fd = fault_density(g, faults, _deficit_at(faults, usgs, stories, s))
    ref = [("Marmara (İstanbul açıkları)", 28.5, 40.8), ("Kahramanmaraş (Pazarcık–Göksun)", 36.9, 37.6),
           ("Hatay (Antakya)", 36.2, 36.2), ("Bingöl–Karlıova", 40.8, 39.3)]
    refs = []
    for n, lo, la in ref:
        rx, ry = (float(v[0]) for v in to_xy(np.array([lo]), np.array([la])))
        # a comparison circle that overlaps a top-10 circle would show a different number for "the same place"
        if all(np.hypot(rx - r["x"], ry - r["y"]) > 1.2 * r["radius_km"] for r in regions):
            refs.append({"near": n, "x": rx, "y": ry, "lon": lo, "lat": la, "radius_km": 75.0, "reference": True})
    for r in regions + refs:
        m = ((g.X - r["x"]) ** 2 + (g.Y - r["y"]) ** 2 <= 75.0 ** 2) & g.mask
        r["fault_model"] = {mt: round(float(1 - np.exp(-out[mt]["r_bg"] * fd[m].sum())), 4) for mt in ("6.0", "7.0")}
        if r.get("reference"):
            r["m6"] = {"p": round(float(1 - np.exp(-out["6.0"]["lam"][m].sum())), 4)}
            r["m7"] = {"p": round(float(1 - np.exp(-out["7.0"]["lam"][m].sum())), 4)}
            regions.append(r)
    out["fault_density"] = fd
    return g, out, regions


COUNTRY_TR = {"TR": None, "GR": "Yunanistan", "CY": "Kıbrıs", "SY": "Suriye", "IQ": "Irak", "IR": "İran",
              "AM": "Ermenistan", "GE": "Gürcistan", "AZ": "Azerbaycan", "BG": "Bulgaristan"}
DIRS = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"]
IL = ("Adana Adıyaman Afyonkarahisar Ağrı Aksaray Amasya Ankara Antalya Ardahan Artvin Aydın Balıkesir Bartın Batman "
      "Bayburt Bilecik Bingöl Bitlis Bolu Burdur Bursa Çanakkale Çankırı Çorum Denizli Diyarbakır Düzce Edirne Elazığ "
      "Erzincan Erzurum Eskişehir Gaziantep Giresun Gümüşhane Hakkâri Hatay Iğdır Isparta İstanbul İzmir Kahramanmaraş "
      "Karabük Karaman Kars Kastamonu Kayseri Kilis Kırıkkale Kırklareli Kırşehir Kocaeli Konya Kütahya Malatya Manisa "
      "Mardin Mersin Muğla Muş Nevşehir Niğde Ordu Osmaniye Rize Sakarya Samsun Şanlıurfa Siirt Sinop Şırnak Sivas "
      "Tekirdağ Tokat Trabzon Tunceli Uşak Van Yalova Yozgat Zonguldak").split()
# GeoNames spells some province centres by the town name
IL_ALIASES = {"Kocaeli": "İzmit", "Sakarya": "Adapazarı", "Hatay": "Antakya", "Mersin": "Mersin", "Hakkâri": "Hakkari",
              "Afyonkarahisar": "Afyonkarahisar", "Şanlıurfa": "Şanlıurfa", "Tunceli": "Tunceli", "İstanbul": "İstanbul"}


def il_centres(places):
    """Province centres located in the gazetteer by name. Villages can share a province's name (there is a
    'Düzce' in İzmir), so among same-named towns the one with the most gazetteer towns within ~15 km wins."""
    tr = [p for p in places if p.get("cc") == "TR"]
    by: dict[str, list] = {}
    for p in tr:
        by.setdefault(p["name"], []).append(p)
    lon = np.array([p["lon"] for p in tr]); lat = np.array([p["lat"] for p in tr])

    def crowd(p):
        return int((((lon - p["lon"]) * 0.78) ** 2 + (lat - p["lat"]) ** 2 < 0.135 ** 2).sum())
    out = []
    for il in IL:
        for n in (IL_ALIASES.get(il, il), il, il.replace("İ", "I"), il.replace("â", "a")):
            if n in by:
                c = max(by[n], key=crowd)
                out.append({"il": il, "lon": c["lon"], "lat": c["lat"]})
                break
    return out


_IL_CACHE: dict = {}


def place_name(places, lon, lat):
    """Nearest gazetteer town; '~N km <dir>' (direction of the point from the town) when farther than 12 km."""
    if not places:
        return None
    c = np.cos(np.radians(lat))
    best = min(places, key=lambda p: ((p["lon"] - lon) * c) ** 2 + (p["lat"] - lat) ** 2)
    dx, dy = (lon - best["lon"]) * c * 111.2, (lat - best["lat"]) * 111.2
    d = float(np.hypot(dx, dy))
    name = best["name"]
    if d > 12:
        az = (np.degrees(np.arctan2(dx, dy)) + 360) % 360
        name = f"{name} ~{round(d / 5) * 5:.0f} km {DIRS[int((az + 22.5) // 45) % 8]}"
    country = COUNTRY_TR.get(best.get("cc", "TR"))
    if country:
        return f"{name} ({country})"
    ils = _IL_CACHE.setdefault(id(places), il_centres(places))
    if ils:  # nearest province centre: a readable anchor, not an administrative assignment
        il = min(ils, key=lambda p: ((p["lon"] - lon) * c) ** 2 + (p["lat"] - lat) ** 2)["il"]
        if il != best["name"]:
            name = f"{name} · {il}"
    return name


def top_regions(g: Grid, out, places, radius_km=75.0, k=10, min_sep=150.0):
    lam6 = out["6.0"]["lam"]
    # expected count within radius of each cell
    r = int(radius_km / g.cell)
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    disk = (xx ** 2 + yy ** 2) <= r * r
    from scipy.signal import fftconvolve
    def disc_sum(a):
        return fftconvolve(a, disk.astype(float), mode="same")
    s6 = disc_sum(lam6)
    s6 = np.where(g.mask, s6, 0)
    order = np.argsort(-s6.ravel())
    picked = []
    for idx in order:
        i, j = divmod(idx, g.nx)
        x, y = g.X[i, j], g.Y[i, j]
        if all(np.hypot(x - p[0], y - p[1]) > min_sep for p in picked):
            picked.append((x, y, i, j))
        if len(picked) >= k:
            break
    res = []
    for (x, y, i, j) in picked:
        rr = {}
        for mt in ("6.0", "7.0"):
            o = out[mt]
            m = ((g.X - x) ** 2 + (g.Y - y) ** 2 <= radius_km ** 2) & g.mask
            L, Llo, Lhi = o["lam"][m].sum(), o["lo"][m].sum(), o["hi"][m].sum()
            rr[mt] = {"p": round(float(1 - np.exp(-L)), 4), "p_90": [round(float(1 - np.exp(-Llo)), 4), round(float(1 - np.exp(-Lhi)), 4)]}
        lon, lat = to_lonlat(np.array([x]), np.array([y]))
        name = place_name(places, float(lon[0]), float(lat[0]))
        res.append({"x": round(float(x), 1), "y": round(float(y), 1), "lon": round(float(lon[0]), 2), "lat": round(float(lat[0]), 2),
                    "near": name, "radius_km": radius_km, "m6": rr["6.0"], "m7": rr["7.0"]})
    return res


def encode_grid(a, lo=-7.0, hi=-1.0):
    """log10 values in [lo, hi] -> uint8 (0 = below lo / outside the region), base64."""
    import base64
    v = np.where(a > 0, (np.log10(np.maximum(a, 1e-30)) - lo) / (hi - lo), -1)
    q = np.where(v < 0, 0, np.clip(np.round(1 + v * 254), 1, 255)).astype(np.uint8)
    return {"encoding": "uint8 log10", "lo": lo, "hi": hi, "data": base64.b64encode(q.tobytes()).decode()}


def build_forecast(df, usgs, faults, places, stories, start="2027-01-01", end="2028-01-01") -> dict:
    d = prepare_catalog(df)
    test = pseudo_prospective(d, faults, usgs, stories)
    ig = test["info_gain_declustered_vs_uniform"]
    best = max((k for k in ig if k != "uniform"), key=lambda k: ig[k])
    g, out, regions = forecast(d, faults, usgs, stories, best, start, end, places)
    fd = out.pop("fault_density")
    grids = {"best_m6": encode_grid(np.where(g.mask, out["6.0"]["lam"], 0)),
             "fault_m6": encode_grid(np.where(g.mask, out["6.0"]["r_bg"] * fd, 0))}
    totals = {mt: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in o.items() if k not in ("lam", "lo", "hi")} for mt, o in out.items()}
    return {
        "window": [start, end], "issued": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "catalog_end": str(d["time"].max().date()),
        "best_model": best, "test": test, "totals": totals, "regions": regions,
        "grid": {"x0": g.x0, "y0": g.y0, "cell_km": g.cell, "nx": g.nx, "ny": g.ny, "unit": "expected M>=6 events per cell per year", **grids},
        "params": {"box": BOX, "kernel_km": H_KM, "reasenberg_jones": RJ, "region_radius_km": 75.0},
        "references": {
            "etas": "Reasenberg & Jones (1989) Science 243; Ogata (1988) JASA 83",
            "testing": "Pseudo-prospective likelihood testing as in CSEP (Schorlemmer et al. 2007, SRL 78)",
            "smoothing": "Helmstetter, Kagan & Jackson (2007) style smoothed seismicity (fixed kernel here)",
            "rates": "USGS ComCat 1900+ declustered (Gardner & Knopoff 1974), Gamma 90% interval",
        },
        "note": ("Probabilities of at least one event, not predictions. The spatial model was chosen by a "
                 "pseudo-prospective test on M>=5 events (2014-2026); M>=6 and M>=7 use the same spatial pattern "
                 "with the long-term observed rate. No method can say exactly when or where the next large "
                 "earthquake will occur."),
    }
