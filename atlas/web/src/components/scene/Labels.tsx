"use client";
// Lightweight label system: one DOM overlay, positions projected each frame (no per-label React roots).
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import * as THREE from "three";
import { fmtNum } from "@/lib/i18n";
import { useStory } from "@/lib/story";
import { useAtlas } from "@/lib/store";
import { useExtent } from "./Guides";
import { terrainHeightKm } from "./Terrain";

export interface LabelItem {
  id: string; x: number; y: number; z: number; text: string; cls?: string; dx?: number; dy?: number; uMin?: number;
  /** collision-managed overlay label: earlier items win; on overlap fall back to `short`, then hide */
  declutter?: boolean; short?: string;
}

const nodes = new Map<string, HTMLDivElement>();

export function niceStep(x: number) {
  const p = 10 ** Math.floor(Math.log10(x)), m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export function useLabelItems(gridDepth: number): LabelItem[] {
  const places = useAtlas((s) => s.assets.places);
  const terrain = useAtlas((s) => s.assets.terrain);
  const layers = useAtlas((s) => s.layers);
  const lang = useAtlas((s) => s.lang);
  const ext = useExtent();
  return useMemo(() => {
    const out: LabelItem[] = [];
    const w = ext.xmax - ext.xmin;
    if (layers.labels && places) {
      const inside = places.places.filter((p: any) => p.x >= ext.xmin && p.x <= ext.xmax && p.y >= ext.ymin && p.y <= ext.ymax);
      const limit = w > 1200 ? 22 : w > 500 ? 30 : 40;
      const tr = inside.filter((p: any) => p.country === "TUR").slice(0, limit);
      const other = inside.filter((p: any) => p.country !== "TUR" && (p.capital || p.pop > 1_500_000)).slice(0, w > 1200 ? 6 : 10);
      [...tr, ...other].forEach((p: any, i: number) => out.push({ id: `pl-${p.name}-${i}`, x: p.x, y: p.y,
        z: (terrain ? Math.max(terrainHeightKm(terrain, p.x, p.y), 0) : 0) + 0.6, text: p.name, cls: i < 6 ? "place major" : "place" }));
    }
    if (layers.depthGrid) {
      const step = gridDepth > 60 ? 20 : 10;
      for (let d = step; d <= gridDepth; d += step)
        out.push({ id: `dg-${d}`, x: ext.xmin, y: ext.ymax, z: -d, text: `${fmtNum(d, lang)} km`, cls: "depth", dx: -30 });
    }
    const L = niceStep(w / 6), x0 = ext.xmin + w * 0.03, y0 = ext.ymin - w * 0.04;
    out.push({ id: "sb-h", x: x0 + L / 2, y: y0, z: 0, text: `${fmtNum(L, lang)} km`, cls: "scale", dy: -12 });
    out.push({ id: "sb-v", x: x0, y: y0, z: -20, text: "20 km", cls: "scale", dx: -30 });
    return out;
  }, [places, terrain, layers.labels, layers.depthGrid, ext, gridDepth, lang]);
}

/** Inside the Canvas: projects label anchors to screen space every frame. */
export function LabelProjector({ items }: { items: LabelItem[] }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const exag = useAtlas((s) => s.exaggeration);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const su = useStory.getState().u;
    const placed: [number, number, number, number][] = [];
    const hits = (b: [number, number, number, number]) => placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]);
    const box = (cx: number, cy: number, text: string): [number, number, number, number] => {
      const w = text.length * 7.2 + 16, h = 20;
      return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    };
    // overlay (declutter) labels first; ordinary place names then yield to them
    const ordered = items.some((i) => i.declutter) ? [...items.filter((i) => i.declutter), ...items.filter((i) => !i.declutter)] : items;
    for (const it of ordered) {
      const el = nodes.get(it.id);
      if (!el) continue;
      if (it.uMin != null && su < it.uMin) { el.style.display = "none"; continue; }
      v.set(it.x, it.y, it.z * exag).project(camera);
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { el.style.display = "none"; continue; }
      el.style.display = "";
      const sx = (v.x * 0.5 + 0.5) * size.width + (it.dx ?? 0), sy = (-v.y * 0.5 + 0.5) * size.height + (it.dy ?? 0);
      if (it.declutter) {
        let text = it.text, b = box(sx, sy, text);
        if (hits(b) && it.short) { text = it.short; b = box(sx, sy, text); }
        if (hits(b)) { el.style.display = "none"; continue; }
        placed.push(b);
        if (el.textContent !== text) el.textContent = text;
      } else if (placed.length && it.cls?.includes("place") && hits(box(sx, sy, it.text))) {
        el.style.display = "none"; continue;
      }
      el.style.transform = `translate(-50%, -50%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    }
  });
  return null;
}

/** Outside the Canvas: the DOM nodes themselves. */
export function LabelOverlay({ items }: { items: LabelItem[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {items.map((it) => (
        <div key={it.id} ref={(el) => { if (el) nodes.set(it.id, el); else nodes.delete(it.id); }}
          className={`label-tag absolute left-0 top-0 ${it.cls?.includes("major") ? "major" : ""} ${it.cls?.includes("depth") ? "num !text-[#7f93b3]" : ""} ${it.cls?.includes("scale") ? "num" : ""} ${it.cls?.includes("story") ? "num story" : ""} ${it.cls?.includes("plate") ? "plate" : ""} ${it.cls?.includes("gap") ? "num gap" : ""}`}
          style={{ display: "none" }}>
          {it.cls?.includes("place") && <span style={{ display: "inline-block", width: 4, height: 4, borderRadius: 2, background: "#dfe7f3", marginRight: 4, verticalAlign: "middle" }} />}
          {it.text}
        </div>
      ))}
    </div>
  );
}
