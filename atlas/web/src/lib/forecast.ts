"use client";
import { create } from "zustand";

interface ForecastState {
  open: boolean;
  data: any | null;
  show: boolean;
  model: "best" | "fault";
  set: (p: Partial<ForecastState>) => void;
}

export const useForecast = create<ForecastState>((set) => ({
  open: false, data: null, show: false, model: "best",
  set: (p) => set(p),
}));

export async function loadForecast() {
  const s = useForecast.getState();
  if (s.data) return s.data;
  const base = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/data";
  const r = await fetch(`${base}/forecast.json`);
  if (!r.ok) throw new Error(`forecast ${r.status}`);
  const data = await r.json();
  useForecast.setState({ data });
  return data;
}

/** Decode a uint8 log10 grid to expected events per cell (0 outside the region). */
export function decodeGrid(g: { lo: number; hi: number; data: string }, n: number): Float32Array {
  const bin = atob(g.data);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const q = bin.charCodeAt(i);
    out[i] = q === 0 ? 0 : Math.pow(10, g.lo + ((q - 1) / 254) * (g.hi - g.lo));
  }
  return out;
}

export const pct = (p: number, lang: "tr" | "en", d = 1) => {
  const s = (p * 100).toFixed(p < 0.01 ? 2 : d);
  return lang === "tr" ? `%${s.replace(".", ",")}` : `${s}%`;
};
