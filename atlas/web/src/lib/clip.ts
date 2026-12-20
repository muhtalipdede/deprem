"use client";
// Daily clip: a 10-second replay of the last 24 hours of earthquakes (USGS + EMSC), filmed frame by
// frame by scripts/daily-clip.mjs and posted to X. The page is /clip; with ?render=1 it renders only
// when the recorder asks for a frame (window.__clip.frame(seconds)), so every frame is deterministic.
import { create } from "zustand";
import { fetchEMSC, fetchUSGS, mergeFeeds, placeText, type LiveEvent } from "./live";

export const CLIP = { duration: 10, fps: 30, intro: 0.6, replayEnd: 8.0, minMag: 2.5 };
const HOUR = 3600e3;

export interface ClipSummary {
  start: string; end: string; count: number; m3: number; m4: number; m5: number;
  largest: { mag: number; place: string; time: string; depth: number; lat: number; lon: number } | null;
  sources: { usgs: number | null; emsc: number | null };
}

interface ClipState {
  status: "loading" | "ok" | "error";
  events: LiveEvent[]; // ascending in time, inside [t0, t1]
  t0: number; t1: number;
  tSec: number;
  summary: ClipSummary | null;
  error?: string;
}

export const useClip = create<ClipState>(() => ({ status: "loading", events: [], t0: 0, t1: 0, tSec: 0, summary: null }));

/** Video time (s) at which an event at epoch ms `t` appears. */
export function appearAt(t: number, t0: number, t1: number) {
  return CLIP.intro + ((t - t0) / Math.max(1, t1 - t0)) * (CLIP.replayEnd - CLIP.intro);
}

/** Epoch ms shown by the clock at video time `sec`. */
export function clockAt(sec: number, t0: number, t1: number) {
  const k = Math.min(1, Math.max(0, (sec - CLIP.intro) / (CLIP.replayEnd - CLIP.intro)));
  return t0 + k * (t1 - t0);
}

export async function loadClip(endIso?: string | null, hours = 24) {
  // The window ends at the given time, or now, rounded down to the minute.
  const t1 = Math.floor((endIso ? Date.parse(endIso) : Date.now()) / 60e3) * 60e3;
  const t0 = t1 - hours * HOUR;
  // Ask the feeds for a little more than the window: EMSC filters on its own clock and the
  // merge needs both sides of the boundary.
  const iso = (t: number) => new Date(t).toISOString().slice(0, 19);
  const [u, e] = await Promise.allSettled([fetchUSGS(iso(t0 - HOUR), iso(t1 + HOUR)), fetchEMSC(iso(t0 - HOUR), iso(t1 + HOUR))]);
  if (u.status === "rejected" && e.status === "rejected") {
    useClip.setState({ status: "error", error: `${u.reason} / ${e.reason}`, t0, t1 });
    return;
  }
  const usgs = u.status === "fulfilled" ? u.value : [];
  const emsc = e.status === "fulfilled" ? e.value : [];
  const events = mergeFeeds(usgs, emsc).filter((x) => x.t >= t0 && x.t <= t1 && x.mag >= CLIP.minMag).sort((a, b) => a.t - b.t);
  const big = events.reduce<LiveEvent | null>((b, x) => (!b || x.mag > b.mag ? x : b), null);
  const summary: ClipSummary = {
    start: new Date(t0).toISOString(), end: new Date(t1).toISOString(), count: events.length,
    m3: events.filter((x) => x.mag >= 3).length, m4: events.filter((x) => x.mag >= 4).length, m5: events.filter((x) => x.mag >= 5).length,
    largest: big ? { mag: big.mag, place: placeText(big.place, "tr"), time: new Date(big.t).toISOString(), depth: big.depth, lat: big.lat, lon: big.lon } : null,
    sources: { usgs: u.status === "fulfilled" ? usgs.length : null, emsc: e.status === "fulfilled" ? emsc.length : null },
  };
  useClip.setState({ status: "ok", events, t0, t1, summary });
}

const TZ = "Europe/Istanbul";
export const fmtClock = (t: number) => new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(t);
export const fmtDay = (t: number) => new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, day: "numeric", month: "long" }).format(t);
export const fmtDayShort = (t: number) => new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, day: "numeric", month: "short" }).format(t);
export const fmtMag = (m: number) => m.toFixed(1).replace(".", ",");
