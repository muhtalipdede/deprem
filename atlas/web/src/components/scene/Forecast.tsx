"use client";
// One-year probability map: expected M>=6 events per 10 km cell (log colour), and the top regions.
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { decodeGrid, pct, useForecast } from "@/lib/forecast";
import type { LabelItem } from "./Labels";

export const FC_LO = -5.0, FC_HI = -3.0; // log10 expected M>=6 per cell per year, colour range

export function fcColor(v: number, out: THREE.Color) {
  // one hue, dark -> bright (amber), for a dark map
  const t = Math.max(0, Math.min(1, v));
  return out.setRGB(0.35 + 0.65 * t, 0.12 + 0.6 * t * t, 0.05 + 0.25 * t * t * t);
}

export default function ForecastLayer() {
  const data = useForecast((s) => s.data);
  const model = useForecast((s) => s.model);
  const obj = useMemo(() => {
    if (!data) return null;
    const G = data.grid;
    const vals = decodeGrid(model === "fault" ? G.fault_m6 : G.best_m6, G.nx * G.ny);
    const px = new Uint8Array(G.nx * G.ny * 4), c = new THREE.Color();
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] <= 0) continue;
      const t = (Math.log10(vals[i]) - FC_LO) / (FC_HI - FC_LO);
      fcColor(t, c);
      px.set([c.r * 255, c.g * 255, c.b * 255, Math.max(0, Math.min(1, t + 0.15)) * 215], i * 4);
    }
    const tex = new THREE.DataTexture(px, G.nx, G.ny, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
    const w = G.nx * G.cell_km, h = G.ny * G.cell_km;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
    m.position.set(G.x0 + w / 2, G.y0 + h / 2, 1);
    m.renderOrder = 33;
    const g = new THREE.Group(); g.name = "forecast"; g.add(m);
    // region rings (top 10 by the tested model)
    const ring: number[] = [];
    for (const r of data.regions.filter((r: any) => !r.reference)) {
      for (let k = 0; k < 64; k++) {
        const a0 = (k / 64) * Math.PI * 2, a1 = ((k + 1) / 64) * Math.PI * 2;
        ring.push(r.x + r.radius_km * Math.cos(a0), r.y + r.radius_km * Math.sin(a0), 2, r.x + r.radius_km * Math.cos(a1), r.y + r.radius_km * Math.sin(a1), 2);
      }
    }
    const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.Float32BufferAttribute(ring, 3));
    const rl = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: "#ffd9a0", transparent: true, opacity: model === "best" ? 0.7 : 0.25, depthTest: false }));
    rl.renderOrder = 34; g.add(rl);
    return g;
  }, [data, model]);
  useEffect(() => () => obj?.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.map?.dispose?.(); o.material?.dispose?.(); }), [obj]);
  return obj ? <primitive object={obj} /> : null;
}

export function forecastLabelItems(data: any, show: boolean, model: string, lang: "tr" | "en"): LabelItem[] {
  if (!show || !data || model !== "best") return [];
  return data.regions.filter((r: any) => !r.reference).map((r: any, i: number) => ({
    id: `fc-${i}`, x: r.x, y: r.y, z: 3, cls: "story", declutter: true,
    text: `${i + 1}. ${r.near} · M6+ ${pct(r.m6.p, lang)}`, short: `${i + 1} · ${pct(r.m6.p, lang)}`,
  }));
}
