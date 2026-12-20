"use client";
import { create } from "zustand";

export type Verdict = "holds" | "weak" | "does_not_hold";
export interface PatternsData { catalog_period: [string, string]; patterns: any[]; note: string }

interface PatternsState {
  open: boolean;
  data: PatternsData | null;
  showNaf: boolean;
  set: (p: Partial<PatternsState>) => void;
}

export const usePatterns = create<PatternsState>((set) => ({
  open: false, data: null, showNaf: false,
  set: (p) => set(p),
}));

export async function loadPatterns() {
  const s = usePatterns.getState();
  if (s.data) return s.data;
  const base = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/data";
  const r = await fetch(`${base}/patterns.json`);
  if (!r.ok) throw new Error(`patterns ${r.status}`);
  const data = (await r.json()) as PatternsData;
  usePatterns.setState({ data });
  return data;
}

export const pattern = (d: PatternsData | null, id: string) => d?.patterns.find((p) => p.id === id);
