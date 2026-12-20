"use client";
// Live feed: the last 30 days of earthquakes from USGS and EMSC, fetched by the browser (both
// services allow cross-origin requests), merged, and refreshed every few minutes. Aftershock
// probabilities for recent M>=5 events use the Türkiye-calibrated model in /data/aftershock.json
// (Reasenberg & Jones with the Bayesian sequence update, Page et al. 2016).
import { create } from "zustand";
import { toXY } from "./projection";

export interface LiveEvent {
  id: string; t: number; lat: number; lon: number; depth: number; mag: number;
  place: string; src: "usgs" | "emsc"; x: number; y: number;
}

export interface AfParams { b: number; p: number; c: number; alpha0: number; beta0: number; mc: number }

export interface LiveSequence {
  main: LiveEvent; ageDays: number; radiusKm: number; nObs: number; nAfter: number; largestAfter: number;
  generic: boolean; // true while the sequence is too young to update the productivity
  probs: { mt: number; p: number; n: number }[]; // next 7 days
}

interface LiveState {
  status: "idle" | "loading" | "ok" | "error";
  events: LiveEvent[];
  fetchedAt: number | null;
  sources: { usgs: number | null; emsc: number | null };
  af: any | null;
  open: boolean;
  sel: LiveEvent | null;
  set: (p: Partial<LiveState>) => void;
}

export const useLive = create<LiveState>((set) => ({
  status: "idle", events: [], fetchedAt: null, sources: { usgs: null, emsc: null }, af: null, open: false, sel: null,
  set: (p) => set(p),
}));

const BOX = { minlat: 35.5, maxlat: 42.5, minlon: 25.5, maxlon: 45.5 };
const DAY = 86400e3;
const REFRESH_MS = 5 * 60e3;

export async function fetchUSGS(start: string, end?: string): Promise<LiveEvent[]> {
  const q = new URLSearchParams({ format: "geojson", starttime: start, ...(end ? { endtime: end } : {}), minlatitude: `${BOX.minlat}`, maxlatitude: `${BOX.maxlat}`,
    minlongitude: `${BOX.minlon}`, maxlongitude: `${BOX.maxlon}`, minmagnitude: "2.5", orderby: "time", limit: "3000" });
  const r = await fetch(`https://earthquake.usgs.gov/fdsnws/event/1/query?${q}`);
  if (!r.ok) throw new Error(`USGS ${r.status}`);
  const j = await r.json();
  return j.features.filter((f: any) => f.properties.mag != null).map((f: any) => ev(
    `usgs:${f.id}`, f.properties.time, f.geometry.coordinates[1], f.geometry.coordinates[0], f.geometry.coordinates[2],
    f.properties.mag, f.properties.place ?? "", "usgs"));
}

export async function fetchEMSC(start: string, end?: string): Promise<LiveEvent[]> {
  const q = new URLSearchParams({ format: "json", start, ...(end ? { end } : {}), minlat: `${BOX.minlat}`, maxlat: `${BOX.maxlat}`, minlon: `${BOX.minlon}`,
    maxlon: `${BOX.maxlon}`, minmag: "2.5", orderby: "time", limit: "3000" });
  const r = await fetch(`https://www.seismicportal.eu/fdsnws/event/1/query?${q}`);
  if (r.status === 204) return [];
  if (!r.ok) throw new Error(`EMSC ${r.status}`);
  const j = await r.json();
  return j.features.filter((f: any) => f.properties.mag != null).map((f: any) => ev(
    `emsc:${f.id}`, Date.parse(f.properties.time), f.properties.lat, f.properties.lon, Math.abs(f.properties.depth ?? 10),
    f.properties.mag, titleCase(f.properties.flynn_region ?? ""), "emsc"));
}

function ev(id: string, t: number, lat: number, lon: number, depth: number, mag: number, place: string, src: "usgs" | "emsc"): LiveEvent {
  const [x, y] = toXY(lon, lat);
  return { id, t, lat, lon, depth: Math.max(0, depth ?? 0), mag, place, src, x, y };
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

/** Same event reported by both agencies: within 60 s and 60 km. EMSC (which relays AFAD/KOERI) wins. */
export function mergeFeeds(usgs: LiveEvent[], emsc: LiveEvent[]): LiveEvent[] {
  const out = [...emsc];
  const sorted = [...emsc].sort((a, b) => a.t - b.t);
  const ts = sorted.map((e) => e.t);
  for (const u of usgs) {
    let lo = 0, hi = ts.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ts[mid] < u.t - 60e3) lo = mid + 1; else hi = mid; }
    let dup = false;
    for (let i = lo; i < sorted.length && sorted[i].t <= u.t + 60e3; i++) {
      if (Math.hypot(sorted[i].x - u.x, sorted[i].y - u.y) < 60) { dup = true; if (!sorted[i].place.includes("of ") && u.place) sorted[i].place = u.place; break; }
    }
    if (!dup) out.push(u);
  }
  return out.sort((a, b) => b.t - a.t);
}

let timer: ReturnType<typeof setInterval> | null = null;

export async function loadLive(force = false) {
  const s = useLive.getState();
  if (s.status === "loading" || (!force && s.fetchedAt && Date.now() - s.fetchedAt < REFRESH_MS / 2)) return;
  useLive.setState({ status: "loading" });
  if (!s.af) {
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/data";
    fetch(`${base}/aftershock.json`).then((r) => (r.ok ? r.json() : null)).then((af) => af && useLive.setState({ af })).catch(() => {});
  }
  const start = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 19);
  const [u, e] = await Promise.allSettled([fetchUSGS(start), fetchEMSC(start)]);
  const usgs = u.status === "fulfilled" ? u.value : [];
  const emsc = e.status === "fulfilled" ? e.value : [];
  if (u.status === "rejected" && e.status === "rejected") {
    useLive.setState({ status: "error", fetchedAt: Date.now() });
  } else {
    useLive.setState({ status: "ok", events: mergeFeeds(usgs, emsc), fetchedAt: Date.now(),
      sources: { usgs: u.status === "fulfilled" ? usgs.length : null, emsc: e.status === "fulfilled" ? emsc.length : null } });
  }
  if (!timer && typeof window !== "undefined") timer = setInterval(() => loadLive(true), REFRESH_MS);
}

// ---------- aftershock model (mirrors backend seismic_atlas/forecast/aftershock.py) ----------

export const radiusKm = (m: number) => Math.max(20, Math.pow(10, -3.22 + 0.69 * m));
export const tMin = (m: number, mc: number) => Math.min(3, Math.max(0.01, Math.pow(10, (m - 4.5 - mc) / 0.75)));

export function omoriInt(t1: number, t2: number, p: number, c: number) {
  if (Math.abs(p - 1) < 1e-9) return Math.log(t2 + c) - Math.log(t1 + c);
  return (Math.pow(t2 + c, 1 - p) - Math.pow(t1 + c, 1 - p)) / (1 - p);
}

/** Gamma posterior of the productivity after observing aftershocks M>=mc up to T days. */
export function posterior(pr: AfParams, mm: number, tt: number[], mags: number[], T: number): [number, number, number] {
  const tm = tMin(mm, pr.mc);
  if (T <= tm) return [pr.alpha0, pr.beta0, 0];
  let n = 0;
  for (let i = 0; i < tt.length; i++) if (tt[i] >= tm && tt[i] <= T && mags[i] >= pr.mc) n++;
  const E = Math.pow(10, pr.b * (mm - pr.mc)) * omoriInt(tm, T, pr.p, pr.c);
  return [pr.alpha0 + n, pr.beta0 + E, n];
}

export function probAtLeastOne(alpha: number, beta: number, pr: AfParams, mm: number, mt: number, t1: number, t2: number) {
  const F = Math.pow(10, pr.b * (mm - mt)) * omoriInt(t1, t2, pr.p, pr.c);
  return { p: 1 - Math.pow(beta / (beta + F), alpha), n: (alpha / beta) * F };
}

/** Recent M>=mmin mainshocks (not aftershocks of a larger recent event) with 7-day probabilities. */
export function liveSequences(events: LiveEvent[], pr: AfParams | null, now = Date.now(), mmin = 5.0, horizon = 7): LiveSequence[] {
  if (!pr) return [];
  const asc = [...events].sort((a, b) => a.t - b.t);
  const big = asc.filter((e) => e.mag >= mmin).sort((a, b) => b.mag - a.mag);
  const taken: LiveEvent[] = [];
  const out: LiveSequence[] = [];
  for (const m of big) {
    const R = radiusKm(m.mag);
    // part of a larger event's sequence (in its zone, within 30 days before or after it)?
    if (taken.some((k) => Math.hypot(k.x - m.x, k.y - m.y) <= radiusKm(k.mag) && Math.abs(k.t - m.t) < 30 * DAY)) continue;
    taken.push(m);
    const after = asc.filter((e) => e.t > m.t && e.id !== m.id && Math.hypot(e.x - m.x, e.y - m.y) <= R);
    const tt = after.map((e) => (e.t - m.t) / DAY), mags = after.map((e) => e.mag);
    const T = Math.max(1e-3, (now - m.t) / DAY);
    const [al, be, nObs] = posterior(pr, m.mag, tt, mags, T);
    const targets = [4, 5, 6].filter((mt) => mt <= Math.max(5, m.mag));
    out.push({
      main: m, ageDays: T, radiusKm: R, nObs, nAfter: after.length, largestAfter: mags.length ? Math.max(...mags) : 0,
      generic: T <= tMin(m.mag, pr.mc),
      probs: targets.map((mt) => ({ mt, ...probAtLeastOne(al, be, pr, m.mag, mt, T, T + horizon) })),
    });
  }
  return out.sort((a, b) => b.main.t - a.main.t);
}

export const ageClass = (ms: number) => (ms < DAY ? 0 : ms < 7 * DAY ? 1 : 2);

export function fmtAgo(ms: number, lang: "tr" | "en") {
  const m = Math.round(ms / 60e3);
  if (m < 60) return lang === "tr" ? `${m} dk önce` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return lang === "tr" ? `${h} sa önce` : `${h} h ago`;
  const d = Math.round(h / 24);
  return lang === "tr" ? `${d} gün önce` : `${d} days ago`;
}

const DIR_TR: Record<string, string> = { N: "K", S: "G", E: "D", W: "B" };
const FLYNN_TR: Record<string, string> = {
  "Western Turkey": "Batı Türkiye", "Eastern Turkey": "Doğu Türkiye", "Central Turkey": "İç Anadolu",
  "Turkey": "Türkiye", "Aegean Sea": "Ege Denizi", "Eastern Mediterranean Sea": "Doğu Akdeniz",
  "Black Sea": "Karadeniz", "Sea Of Marmara": "Marmara Denizi", "Turkey-Syria Border Region": "Türkiye–Suriye sınırı",
  "Turkey-Iran Border Region": "Türkiye–İran sınırı", "Iran-Iraq Border Region": "İran–Irak sınırı",
  "Dodecanese Islands, Greece": "Onikiadalar (Yunanistan)", "Crete, Greece": "Girit (Yunanistan)",
  "Greece": "Yunanistan", "Southern Greece": "Güney Yunanistan", "Cyprus Region": "Kıbrıs", "Northern Iraq": "Kuzey Irak",
  "Northwestern Iran": "Kuzeybatı İran", "Western Iran": "Batı İran", "Armenia": "Ermenistan", "Georgia": "Gürcistan",
  "Syria": "Suriye", "Bulgaria": "Bulgaristan", "Armenia-Azerbaijan-Iran Border Reg": "Ermenistan–Azerbaycan–İran sınırı",
};
const COUNTRY_TR: Record<string, string> = { Turkey: "", "Türkiye": "", Greece: " (Yunanistan)", Iran: " (İran)", Iraq: " (Irak)", Syria: " (Suriye)",
  Georgia: " (Gürcistan)", Armenia: " (Ermenistan)", Cyprus: " (Kıbrıs)", Bulgaria: " (Bulgaristan)", Azerbaijan: " (Azerbaycan)" };

/** Place text in the UI language: USGS "34 km ESE of Erciş, Turkey" → "Erciş ~34 km DGD". */
export function placeText(place: string, lang: "tr" | "en"): string {
  if (lang !== "tr" || !place) return place;
  const m = place.match(/^(\d+) km ([NSEW]+) of (.+?)(?:, ([^,]+))?$/);
  if (m) return `${m[3]} ~${m[1]} km ${m[2].split("").map((c) => DIR_TR[c] ?? c).join("")}${COUNTRY_TR[m[4] ?? "Turkey"] ?? ` (${m[4]})`}`;
  return FLYNN_TR[place] ?? place;
}
