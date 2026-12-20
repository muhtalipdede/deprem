"use client";
// Plate motion layer: PB2002 boundaries, GPS rigid-plate velocity arrows (Eurasia fixed) and particles
// advected through that velocity field in accelerated time (1 s on screen = 1 Myr). Visual only.
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { toXY } from "@/lib/projection";
import { useAtlas } from "@/lib/store";
import { terrainHeightKm } from "./Terrain";

export const PLATE_COLORS: Record<string, string> = { AT: "#c3b2ff", AR: "#ff7b6b", EU: "#7fa6d9", AF: "#9aa7b8", AS: "#9aa7b8" };
const KM_PER_MYR_PER_MM_YR = 1; // 1 mm/yr = 1 km/Myr
export const MYR_PER_SECOND = 1;
const N = 2600;

interface Grid { x0: number; y0: number; d: number; nx: number; ny: number; vx: Float32Array; vy: Float32Array; plate: string[]; has: Uint8Array }

function buildGrid(points: any[], d: number): Grid {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const nx = Math.round((Math.max(...xs) - x0) / d) + 1, ny = Math.round((Math.max(...ys) - y0) / d) + 1;
  const vx = new Float32Array(nx * ny), vy = new Float32Array(nx * ny), has = new Uint8Array(nx * ny), plate = new Array(nx * ny).fill("");
  for (const p of points) {
    const i = Math.round((p.x - x0) / d), j = Math.round((p.y - y0) / d), k = j * nx + i;
    plate[k] = p.plate;
    if (p.vx != null) { vx[k] = p.vx; vy[k] = p.vy; has[k] = 1; }
  }
  return { x0, y0, d, nx, ny, vx, vy, plate, has };
}

function sample(g: Grid, x: number, y: number) {
  const i = Math.round((x - g.x0) / g.d), j = Math.round((y - g.y0) / g.d);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return null;
  const k = j * g.nx + i;
  return g.has[k] ? k : null;
}

export default function Plates() {
  const plates = useAtlas((s) => s.assets.plates);
  const terrain = useAtlas((s) => s.assets.terrain);
  const zAt = useMemo(() => (x: number, y: number) => (terrain ? Math.max(terrainHeightKm(terrain, x, y), 0) : 0) + 0.6, [terrain]);
  const data = useMemo(() => {
    if (!plates) return null;
    const g = buildGrid(plates.points, plates.grid_spacing_km);
    const moving = plates.points.filter((p: any) => p.vx != null && Math.hypot(p.vx, p.vy) > 0.5);
    // boundaries
    const bpos: number[] = [];
    for (const b of plates.boundaries) for (let i = 0; i < b.xy.length - 1; i++) {
      const [ax, ay] = b.xy[i], [bx, by] = b.xy[i + 1];
      bpos.push(ax, ay, zAt(ax, ay) + 0.3, bx, by, zAt(bx, by) + 0.3);
    }
    const bound = new THREE.BufferGeometry();
    bound.setAttribute("position", new THREE.Float32BufferAttribute(bpos, 3));
    // arrows on a coarser lattice: shaft + two head strokes, 2.2 km per mm/yr
    const apos: number[] = [], acol: number[] = [];
    const c = new THREE.Color();
    plates.points.forEach((p: any) => {
      if (p.vx == null) return;
      const i = Math.round(p.x / plates.grid_spacing_km), j = Math.round(p.y / plates.grid_spacing_km);
      if (i % 3 || j % 3) return;
      const sp = Math.hypot(p.vx, p.vy); if (sp < 0.5) return;
      const L = sp * 2.2, ux = p.vx / sp, uy = p.vy / sp;
      const z = zAt(p.x, p.y) + 0.8;
      const tx = p.x + ux * L, ty = p.y + uy * L, h = Math.min(14, L * 0.35);
      apos.push(p.x, p.y, z, tx, ty, z,
        tx, ty, z, tx - ux * h - uy * h * 0.55, ty - uy * h + ux * h * 0.55, z,
        tx, ty, z, tx - ux * h + uy * h * 0.55, ty - uy * h - ux * h * 0.55, z);
      c.set(PLATE_COLORS[p.plate] ?? "#fff");
      for (let k = 0; k < 6; k++) acol.push(c.r, c.g, c.b);
    });
    const arrows = new THREE.BufferGeometry();
    arrows.setAttribute("position", new THREE.Float32BufferAttribute(apos, 3));
    arrows.setAttribute("color", new THREE.Float32BufferAttribute(acol, 3));
    // particles (streaks)
    const ppos = new Float32Array(N * 6), pcol = new Float32Array(N * 6);
    const parts = new Float32Array(N * 4); // x, y, age, life
    const pk = new Int32Array(N);
    const seed = (i: number) => {
      const p = moving[(Math.random() * moving.length) | 0];
      parts[i * 4] = p.x + (Math.random() - 0.5) * g.d; parts[i * 4 + 1] = p.y + (Math.random() - 0.5) * g.d;
      parts[i * 4 + 2] = 0; parts[i * 4 + 3] = 2.5 + Math.random() * 3.5;
      pk[i] = -1;
    };
    for (let i = 0; i < N; i++) { seed(i); parts[i * 4 + 2] = Math.random() * parts[i * 4 + 3]; }
    const streaks = new THREE.BufferGeometry();
    streaks.setAttribute("position", new THREE.BufferAttribute(ppos, 3).setUsage(THREE.DynamicDrawUsage));
    streaks.setAttribute("color", new THREE.BufferAttribute(pcol, 3).setUsage(THREE.DynamicDrawUsage));
    // labels data: mean speed per plate
    const mean = (code: string) => {
      const v = plates.points.filter((p: any) => p.plate === code && p.vx != null);
      return v.length ? v.reduce((s: number, p: any) => s + Math.hypot(p.vx, p.vy), 0) / v.length : null;
    };
    return { g, bound, arrows, streaks, ppos, pcol, parts, seed, pk, speeds: { AT: mean("AT"), AR: mean("AR") } };
  }, [plates, zAt]);
  useEffect(() => () => { data?.bound.dispose(); data?.arrows.dispose(); data?.streaks.dispose(); }, [data]);
  const cols = useMemo(() => Object.fromEntries(Object.entries(PLATE_COLORS).map(([k, v]) => [k, new THREE.Color(v)])), []);
  useFrame((_, dtRaw) => {
    if (!data) return;
    const dt = Math.min(dtRaw, 0.1) * MYR_PER_SECOND;
    const { g, parts, ppos, pcol, seed } = data;
    for (let i = 0; i < N; i++) {
      let x = parts[i * 4], y = parts[i * 4 + 1];
      const k = sample(g, x, y);
      parts[i * 4 + 2] += dtRaw;
      if (k == null || parts[i * 4 + 2] > parts[i * 4 + 3]) { seed(i); continue; }
      const vx = g.vx[k] * KM_PER_MYR_PER_MM_YR, vy = g.vy[k] * KM_PER_MYR_PER_MM_YR;
      x += vx * dt; y += vy * dt;
      parts[i * 4] = x; parts[i * 4 + 1] = y;
      const z = zAt(x, y) + 1;
      const tail = 0.6; // Myr of trail
      ppos.set([x - vx * tail, y - vy * tail, z, x, y, z], i * 6);
      const age = parts[i * 4 + 2] / parts[i * 4 + 3];
      const fade = Math.sin(Math.PI * Math.min(1, age)) ;
      const c = cols[g.plate[k]] ?? cols.AT;
      pcol.set([c.r * fade * 0.15, c.g * fade * 0.15, c.b * fade * 0.15, c.r * fade, c.g * fade, c.b * fade], i * 6);
    }
    data.streaks.attributes.position.needsUpdate = true;
    data.streaks.attributes.color.needsUpdate = true;
  });
  if (!data) return null;
  return (
    <group name="plates">
      <lineSegments geometry={data.bound} renderOrder={62}>
        <lineBasicMaterial color="#d38bff" transparent opacity={0.95} depthWrite={false} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={data.arrows} renderOrder={63}>
        <lineBasicMaterial vertexColors transparent opacity={0.7} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={data.streaks} renderOrder={64} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={1} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

export function plateLabelItems(plates: any, lang: "tr" | "en") {
  if (!plates) return [];
  const sp = (code: string) => {
    const v = plates.points.filter((p: any) => p.plate === code && p.vx != null);
    return v.length ? v.reduce((s: number, p: any) => s + Math.hypot(p.vx, p.vy), 0) / v.length : 0;
  };
  const tr = lang === "tr";
  const items: [string, number, number, string][] = [
    ["EU", 34, 43.1, tr ? "AVRASYA PLAKASI · sabit referans" : "EURASIAN PLATE · fixed reference"],
    ["AT", 33.2, 38.6, tr ? `ANADOLU · ~${Math.round(sp("AT"))} mm/yıl batıya` : `ANATOLIA · ~${Math.round(sp("AT"))} mm/yr west`],
    ["AR", 41.5, 35.2, tr ? `ARAP · ~${Math.round(sp("AR"))} mm/yıl kuzeye` : `ARABIA · ~${Math.round(sp("AR"))} mm/yr north`],
    ["AF", 30.5, 33.9, tr ? "AFRİKA · bu modelde hız yok" : "AFRICA · no velocity in this model"],
    ["AS", 25.2, 37.6, tr ? "EGE · modellenmedi" : "AEGEAN · not modelled"],
  ];
  return items.map(([code, lon, lat, text]) => { const [x, y] = toXY(lon, lat); return { id: `plate-${code}`, x, y, z: 3, text, cls: "plate" }; });
}
