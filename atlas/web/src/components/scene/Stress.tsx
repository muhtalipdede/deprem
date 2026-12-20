"use client";
// Coulomb stress change (ΔCFS) from the simplified rupture model: a map slice at 10 km depth resolved on the
// mainshock mechanism, GEM receiver faults resolved on their own geometry, and the source patches.
// Model output, shown after the mainshock only.
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useStory, type StressData } from "@/lib/story";

export function cfsColor(v: number, out: THREE.Color) {
  // diverging: blue (relaxed) - transparent - red (loaded); saturates at ±1 bar
  const t = Math.max(-1, Math.min(1, v));
  if (t >= 0) out.setRGB(1, 0.55 - 0.35 * t, 0.35 - 0.25 * t); else out.setRGB(0.3 + 0.1 * t, 0.55 + 0.1 * t, 1);
  return out;
}

function StressMap({ s }: { s: StressData }) {
  const ref = useRef<THREE.Mesh>(null);
  const { tex, w, h, cx, cy } = useMemo(() => {
    const m = s.map, data = new Uint8Array(m.nx * m.ny * 4), c = new THREE.Color();
    for (let i = 0; i < m.values.length; i++) {
      const v = m.values[i];
      cfsColor(v, c);
      // fade out below ~0.05 bar (well under model uncertainty) and toward the grid edge
      const a = Math.min(1, Math.max(0, (Math.abs(v) - 0.05) / 0.95));
      const ix = i % m.nx, iy = Math.floor(i / m.nx);
      const e = Math.min(1, Math.min(ix, iy, m.nx - 1 - ix, m.ny - 1 - iy) / 12);
      data.set([c.r * 255, c.g * 255, c.b * 255, 215 * Math.sqrt(a) * e], i * 4);
    }
    const t = new THREE.DataTexture(data, m.nx, m.ny, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    const w = m.dx * (m.nx - 1), h = m.dx * (m.ny - 1);
    return { tex: t, w, h, cx: m.x0 + w / 2, cy: m.y0 + h / 2 };
  }, [s]);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame(() => {
    const st = useStory.getState();
    if (!ref.current) return;
    ref.current.visible = st.showStress && st.u >= 0 && !st.intro;
    (ref.current.material as THREE.MeshBasicMaterial).opacity = Math.min(0.8, Math.max(st.u, 0) / 0.5);
  });
  return (
    <mesh ref={ref} position={[cx, cy, -s.map.depth_km]} renderOrder={34} name="stress-map">
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
    </mesh>
  );
}

function ReceiverFaults({ s }: { s: StressData }) {
  const ref = useRef<THREE.LineSegments>(null);
  const geom = useMemo(() => {
    const pos: number[] = [], col: number[] = [], c = new THREE.Color();
    for (const f of s.faults) for (let i = 0; i < f.xy.length - 1; i++) {
      const v = f.dcfs_bar[i];
      if (v == null) c.set("#6b7488"); else cfsColor(v * 3, c);
      pos.push(f.xy[i][0], f.xy[i][1], 0.6, f.xy[i + 1][0], f.xy[i + 1][1], 0.6);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [s]);
  useEffect(() => () => geom.dispose(), [geom]);
  useFrame(() => { const st = useStory.getState(); if (ref.current) ref.current.visible = st.showStress && st.u >= 0 && !st.intro; });
  return (
    <lineSegments ref={ref} geometry={geom} renderOrder={66}>
      <lineBasicMaterial vertexColors transparent opacity={1} depthWrite={false} depthTest={false} toneMapped={false} />
    </lineSegments>
  );
}

function SourcePatches({ s }: { s: StressData }) {
  const ref = useRef<THREE.Mesh>(null);
  const geom = useMemo(() => {
    const pos: number[] = [], idx: number[] = [];
    for (const p of s.patches) {
      const a = THREE.MathUtils.degToRad(p.strike), d = THREE.MathUtils.degToRad(p.dip);
      const sx = Math.sin(a) * p.length_km / 2, sy = Math.cos(a) * p.length_km / 2;
      const h = p.width_km * Math.cos(d), dz = p.width_km * Math.sin(d);
      const dx = Math.cos(a) * h, dy = -Math.sin(a) * h; // down-dip, to the right of strike
      const b = pos.length / 3;
      pos.push(p.x - sx, p.y - sy, -p.top_km, p.x + sx, p.y + sy, -p.top_km,
        p.x + sx + dx, p.y + sy + dy, -p.top_km - dz, p.x - sx + dx, p.y - sy + dy, -p.top_km - dz);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return g;
  }, [s]);
  useEffect(() => () => geom.dispose(), [geom]);
  useFrame(() => { const st = useStory.getState(); if (ref.current) ref.current.visible = st.showStress && st.u >= 0 && !st.intro; });
  return (
    <mesh ref={ref} geometry={geom} renderOrder={36}>
      <meshBasicMaterial color="#f1f4ff" transparent opacity={0.28} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

export default function StressLayer() {
  const s = useStory((st) => st.stress);
  if (!s) return null;
  return (<><StressMap s={s} /><ReceiverFaults s={s} /><SourcePatches s={s} /></>);
}
