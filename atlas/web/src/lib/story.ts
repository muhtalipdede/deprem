// Story (sequence replay) mode: data loading, log-time mapping and playback state.
// A replay of catalogued events only. Nothing here forecasts anything.
import { create } from "zustand";
import { decodePoints, type PointColumns } from "./formats";
import { fetchBuf } from "./data";
import type { Lang } from "./i18n";
import { useFly } from "./fly";
import { useAtlas } from "./store";

// Story mode uses ×2 vertical exaggeration so deep events and rupture sheets are not visually stretched; restored on exit.
let prevExag: number | null = null;

const BASE = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/data/sequences";

export interface SeqEvent { time: string; dt_s: number; magnitude: number; lon: number; lat: number; depth_km: number;
  depth_fixed: boolean; x_km: number; y_km: number; source: string; place: string | null }
export interface SequenceMeta {
  id: string; name: Record<Lang, string>; mainshock: SeqEvent; major_events: SeqEvent[];
  window: { days_before: number; days_after: number; radius_km: number; definition: string };
  n_events: number; n_before: number; n_after: number; n_after_1d: number;
  max_before: number | null; max_after: number | null; mc_after: number | null; mc_before: number | null;
  fixed_depth_fraction: number | null; sources: string[]; center_xy_km: [number, number];
  plate_motion?: Record<"AT" | "AR" | "AT_rel_AR", { ve_mm_yr: number; vn_mm_yr: number; speed_mm_yr: number; azimuth_deg: number }> & { reference: string };
  stress?: { model: any; validation: null | { n_aftershocks: number; fraction_positive: number | null; area_fraction_positive: number | null; definition: string };
    receiver_mechanism: { strike: number; dip: number; rake: number } };
  rupture_estimate: null | { length_km: number; width_km: number; reference: string; strike_deg: number; elongation: number;
    center_xy_km: [number, number]; strike_source: string; strike_reliable: boolean };
}
export interface StressData {
  patches: { x: number; y: number; top_km: number; strike: number; dip: number; length_km: number; width_km: number; rake: number }[];
  map: { x0: number; y0: number; dx: number; nx: number; ny: number; depth_km: number; values: Float32Array };
  faults: { xy: number[][]; dcfs_bar: (number | null)[] }[];
}
export interface SequenceData extends PointColumns { dt: Float32Array; u: Float32Array }

/** Log-time: u = sign(t)·log10(|t|/T0 + 1), T0 = 60 s. Seconds and minutes near the mainshock get as much
 *  screen time as months far from it, so foreshocks and the first aftershocks can be seen one by one. */
export const T0 = 60;
export const secToU = (s: number) => Math.sign(s) * Math.log10(Math.abs(s) / T0 + 1);
export const uToSec = (u: number) => Math.sign(u) * T0 * (10 ** Math.abs(u) - 1);

export interface StoryState {
  index: SequenceMeta[] | null;
  galleryOpen: boolean;
  active: SequenceMeta | null;
  data: SequenceData | null;
  loading: boolean;
  u: number; uMin: number; uMax: number;
  stress: StressData | null; showStress: boolean;
  /** intro card: tectonic setting and plate motion before the replay starts */
  intro: boolean;
  playing: boolean; speed: number; cinematic: boolean; colorMode: "depth" | "phase"; sound: boolean;
  /** wall-clock bump the scene uses for shake/flash on big events (set by the player) */
  shock: { mag: number; at: number } | null;
  set: (p: Partial<StoryState>) => void;
}

export const useStory = create<StoryState>((set) => ({
  index: null, galleryOpen: false, active: null, data: null, loading: false,
  u: 0, uMin: -5, uMax: 5, stress: null, showStress: true, intro: false, playing: false, speed: 1, cinematic: true, colorMode: "depth", sound: false, shock: null,
  set: (p) => set(p),
}));

export async function loadStoryIndex() {
  const s = useStory.getState();
  if (s.index) return s.index;
  const r = await fetch(`${BASE}/index.json`);
  if (!r.ok) throw new Error(`${r.status} sequences index`);
  const j = await r.json();
  useStory.getState().set({ index: j.sequences });
  return j.sequences as SequenceMeta[];
}

export async function openStory(meta: SequenceMeta) {
  useFly.getState().set({ active: null, playing: false });
  if (prevExag == null) prevExag = useAtlas.getState().exaggeration;
  useAtlas.getState().set({ exaggeration: 2 });
  useStory.getState().set({ loading: true, galleryOpen: false, active: meta, data: null, playing: false, intro: true });
  useStory.getState().set({ stress: null });
  fetch(`${BASE}/${meta.id}.stress.json`).then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (!j || useStory.getState().active?.id !== meta.id) return;
    const raw = atob(j.map.data), q = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) q[i] = (raw.charCodeAt(i) << 24) >> 24;
    const S = j.map.scale_bar, k = Math.asinh(j.map.vmax_bar / S) / 127, values = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) values[i] = S * Math.sinh(q[i] * k);
    useStory.getState().set({ stress: { patches: j.patches, faults: j.faults, map: { ...j.map, values } } });
  }).catch((e) => console.error("stress", e));
  const buf = await fetchBuf(`${BASE}/${meta.id}.bin.gz`);
  const p = decodePoints(buf);
  // dt_s is an extra column of the same SAP1 container
  const dv = new DataView(buf);
  const hlen = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen)));
  const c = head.columns.find((k: any) => k.name === "dt_s");
  const dt = new Float32Array(buf.slice(8 + hlen + c.offset, 8 + hlen + c.offset + c.length));
  const u = new Float32Array(dt.length);
  for (let i = 0; i < dt.length; i++) u[i] = secToU(dt[i]);
  const uMin = secToU(-meta.window.days_before * 86400), uMax = secToU(meta.window.days_after * 86400);
  // start a little before the last week so the approach is visible without a long wait
  useStory.getState().set({ data: { ...p, dt, u }, loading: false, uMin, uMax, u: secToU(-30 * 86400), playing: !useStory.getState().intro, shock: null });
}

export function startStory() {
  useStory.getState().set({ intro: false, playing: true });
}

export function closeStory() {
  if (!useStory.getState().active) return;
  useStory.getState().set({ active: null, data: null, stress: null, playing: false, shock: null });
  if (prevExag != null) { useAtlas.getState().set({ exaggeration: prevExag }); prevExag = null; }
}

/** First index with u[i] > x (events are sorted by time). */
export function upperBound(u: Float32Array, x: number) {
  let lo = 0, hi = u.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (u[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}

export function fmtRel(sec: number, lang: Lang) {
  const a = Math.abs(sec), sign = sec < 0 ? "−" : "+";
  const tr = lang === "tr";
  const parts: [number, string, string][] = [[86400 * 30.44, "ay", "mo"], [86400 * 7, "hf", "wk"], [86400, "gün", "d"], [3600, "sa", "h"], [60, "dk", "min"], [1, "sn", "s"]];
  if (a < 1) return tr ? "ana şok" : "mainshock";
  for (let i = 0; i < parts.length; i++) {
    const [k, t, e] = parts[i];
    if (a >= k) {
      const n = Math.floor(a / k);
      const rest = parts[i + 1] && i >= 2 ? Math.floor((a - n * k) / parts[i + 1][0]) : 0;
      return `${sign}${n} ${tr ? t : e}${rest ? ` ${rest} ${tr ? parts[i + 1][1] : parts[i + 1][2]}` : ""}`;
    }
  }
  return "";
}

/** Radiated energy, Gutenberg–Richter: log10 E[J] = 1.5 M + 4.8 */
export const energyJ = (m: number) => 10 ** (1.5 * m + 4.8);

export function fmtLocal(iso: string, lang: Lang) {
  return new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-GB", { timeZone: "Europe/Istanbul", year: "numeric", month: "short",
    day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
}
