"use client";
// Seismic-gap indicator: GEM fault traces coloured by slip deficit (GEM slip rate x time since the last
// catalogued Mw>=6.5 rupture, USGS 1900+), with the simplified rupture extents of those events.
// Model indicator under simple assumptions; not a probability.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { useAtlas } from "@/lib/store";
import { terrainHeightKm } from "./Terrain";
import type { LabelItem } from "./Labels";

export const DEFICIT_STOPS: [number, string][] = [[0, "#5a4aa8"], [0.5, "#9b3fb0"], [1.5, "#e0447a"], [3, "#ff9a3c"], [5, "#fff1a8"]];
export const DEFICIT_MAX = 5;

export function deficitColor(m: number, out: THREE.Color) {
  const v = Math.max(0, Math.min(DEFICIT_MAX, m));
  for (let i = 1; i < DEFICIT_STOPS.length; i++) {
    const [b, cb] = DEFICIT_STOPS[i];
    if (v <= b || i === DEFICIT_STOPS.length - 1) {
      const [a, ca] = DEFICIT_STOPS[i - 1];
      return out.set(ca).lerp(new THREE.Color(cb), (v - a) / (b - a || 1));
    }
  }
  return out;
}

function fat(pos: number[], col: number[], width: number, opacity = 1) {
  const g = new LineSegmentsGeometry();
  g.setPositions(pos);
  g.setColors(col);
  const m = new LineMaterial({ vertexColors: true, linewidth: width, transparent: opacity < 1, opacity, depthWrite: false, toneMapped: false });
  const l = new LineSegments2(g, m);
  l.renderOrder = 64;
  return l;
}

export default function Gaps() {
  const gaps = useAtlas((s) => s.assets.gaps);
  const terrain = useAtlas((s) => s.assets.terrain);
  const objs = useMemo(() => {
    if (!gaps) return null;
    const z = (x: number, y: number) => (terrain ? Math.max(terrainHeightKm(terrain, x, y), 0) : 0) + 0.8;
    const sPos: number[] = [], sCol: number[] = [];
    const pos: number[] = [], col: number[] = [], lbPos: number[] = [], lbCol: number[] = [], c = new THREE.Color();
    for (const f of gaps.faults) {
      const w = f.rate_mm_yr >= 8; // fast faults drawn wider
      for (let i = 0; i < f.xy.length - 1; i++) {
        const [x0, y0] = f.xy[i], [x1, y1] = f.xy[i + 1];
        const d = 0.5 * (f.deficit_m[i] + f.deficit_m[i + 1]);
        deficitColor(d, c);
        (w ? pos : sPos).push(x0, y0, z(x0, y0), x1, y1, z(x1, y1));
        (w ? col : sCol).push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (f.last_event[i] < 0 && f.last_event[i + 1] < 0 && w) {
          // lower bound (no Mw>=6.5 since 1900): thin white core
          lbPos.push(x0, y0, z(x0, y0) + 0.05, x1, y1, z(x1, y1) + 0.05);
          lbCol.push(1, 1, 1, 1, 1, 1);
        }
      }
    }
    const rPos: number[] = [], rCol: number[] = [];
    for (const e of gaps.events) for (const l of e.rupture_lines) {
      const [x0, y0, x1, y1] = l;
      rPos.push(x0, y0, z(x0, y0) + 0.3, x1, y1, z(x1, y1) + 0.3);
      rCol.push(0.45, 0.95, 1, 0.45, 0.95, 1);
    }
    const g = new THREE.Group();
    g.name = "gaps";
    if (sPos.length) g.add(fat(sPos, sCol, 2, 0.9));
    g.add(fat(pos, col, 5.5));
    if (lbPos.length) g.add(fat(lbPos, lbCol, 1.2, 0.85));
    if (rPos.length) { const r = fat(rPos, rCol, 1.5, 0.75); r.renderOrder = 65; g.add(r); }
    return g;
  }, [gaps, terrain]);
  useEffect(() => () => {
    objs?.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
  }, [objs]);
  if (!objs) return null;
  return <primitive object={objs} />;
}

export function gapLabelItems(gaps: any): LabelItem[] {
  if (!gaps) return [];
  // anchored at the catalogued epicentre (not the rupture-line midpoint, which can drift onto a
  // neighbouring segment); story events, then larger events, win where labels would collide
  const cand = gaps.events.filter((e: any) => e.mw >= 7.0 && e.rupture_lines.length)
    .sort((a: any, b: any) => (Number(b.rupture_method.startsWith("story")) - Number(a.rupture_method.startsWith("story"))) || b.mw - a.mw);
  const kept: any[] = [];
  for (const e of cand) if (kept.every((k) => Math.hypot(k.x - e.x, k.y - e.y) > 55)) kept.push(e);
  return kept.map((e: any) => ({ id: `gap-${e.usgs_id}`, x: e.x, y: e.y, z: 2, cls: "gap", declutter: true, short: `${e.year}`,
    text: `${e.year} M${e.mw.toFixed(1)}${e.rupture_method.startsWith("story") ? " · model" : ""}` }));
}
