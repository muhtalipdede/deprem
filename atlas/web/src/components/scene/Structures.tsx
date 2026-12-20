"use client";
import type { ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { depthColor, PALETTE } from "@/lib/colors";
import type { MeshData } from "@/lib/formats";
import { useAtlas, type ColorBy, type Plane, type Tube } from "@/lib/store";
import { rimMaterial } from "./materials";

const SUPPORT_RAMP = [new THREE.Color("#ffd36b"), new THREE.Color("#ff7a1a"), new THREE.Color("#7a4bc4"), new THREE.Color("#3b4a6b")];

function rampColor(t: number, ramp: THREE.Color[], out: THREE.Color) {
  const x = Math.max(0, Math.min(1, t)) * (ramp.length - 1), i = Math.min(Math.floor(x), ramp.length - 2);
  return out.copy(ramp[i]).lerp(ramp[i + 1], x - i);
}

function colorsFor(m: MeshData, mode: ColorBy): Float32Array {
  const n = m.positions.length / 3, col = new Float32Array(n * 3), c = new THREE.Color();
  const sup = m.attributes.support_km, stab = m.attributes.stability;
  for (let i = 0; i < n; i++) {
    if (mode === "support" && sup) rampColor(sup[i] / 20, SUPPORT_RAMP, c); // 0 km (on data) → 20+ km (far from any event)
    else if (mode === "stability" && stab) rampColor(1 - stab[i], SUPPORT_RAMP, c); // 1 = always present in bootstrap
    else depthColor(-m.positions[i * 3 + 2], c);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  return col;
}

function geometryFor(m: MeshData, mode: ColorBy) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
  g.setAttribute("color", new THREE.BufferAttribute(colorsFor(m, mode), 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  return g;
}

const select = (kind: "structure" | "tube" | "plane", id: string) => (e: ThreeEvent<MouseEvent>) => {
  if (useAtlas.getState().tool !== "none") return;
  e.stopPropagation();
  const cur = useAtlas.getState().selection;
  useAtlas.getState().set({ selection: cur && cur.id === id && cur.kind === kind ? null : { kind, id } });
};

export function Volumes() {
  const recon = useAtlas((s) => s.recon);
  const colorBy = useAtlas((s) => s.colorBy);
  const opacity = useAtlas((s) => s.meshOpacity);
  const minVisible = useAtlas((s) => s.minVisibleEvents);
  const selection = useAtlas((s) => s.selection);
  const meshes = useMemo(() => (recon?.meshes ?? []).filter((m) => (m.meta.kind ?? "density_isosurface") === "density_isosurface"), [recon]);
  const geoms = useMemo(() => meshes.map((m) => geometryFor(m, colorBy)), [meshes, colorBy]);
  const mat = useMemo(() => rimMaterial({ opacity }), [opacity]);
  const matSel = useMemo(() => rimMaterial({ opacity: Math.max(opacity, 0.9), color: PALETTE.selected, emissive: 0.35 }), [opacity]);
  useEffect(() => () => geoms.forEach((g) => g.dispose()), [geoms]);
  return (
    <group name="density-volumes">
      {meshes.map((m, i) => ((m.meta.n_events as number) ?? 0) >= minVisible && (
        <mesh key={`${recon?.label}-${m.meta.id}`} geometry={geoms[i]} renderOrder={30}
          material={selection?.kind === "structure" && selection.id === m.meta.id ? matSel : mat}
          onClick={select("structure", m.meta.id)}
          onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; }}
          onPointerOut={() => (document.body.style.cursor = "")} />
      ))}
    </group>
  );
}

/** Variable-radius tube along a centre-line (parallel-transport frames). Radii are true-scale km. */
export function tubeGeometry(points: number[][], radii: number[], scale: number, segments = 14) {
  const n = points.length, P = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const T = P.map((_, i) => P[Math.min(i + 1, n - 1)].clone().sub(P[Math.max(i - 1, 0)]).normalize());
  const ref = Math.abs(T[0].z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  let N = new THREE.Vector3().crossVectors(T[0], ref).normalize();
  const pos = new Float32Array((n * segments + 2) * 3), nor = new Float32Array((n * segments + 2) * 3), col = new Float32Array((n * segments + 2) * 3);
  const c = new THREE.Color(), v = new THREE.Vector3(), B = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i) { N = N.sub(T[i].clone().multiplyScalar(N.dot(T[i]))).normalize(); }
    B.crossVectors(T[i], N);
    depthColor(-P[i].z, c);
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2;
      v.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      const o = (i * segments + k) * 3;
      nor.set([v.x, v.y, v.z], o);
      pos.set([P[i].x + v.x * radii[i] * scale, P[i].y + v.y * radii[i] * scale, Math.min(P[i].z + v.z * radii[i] * scale, 0)], o);
      col.set([c.r, c.g, c.b], o);
    }
  }
  const c0 = n * segments, c1 = c0 + 1;
  pos.set([P[0].x, P[0].y, P[0].z], c0 * 3); pos.set([P[n - 1].x, P[n - 1].y, P[n - 1].z], c1 * 3);
  nor.set([-T[0].x, -T[0].y, -T[0].z], c0 * 3); nor.set([T[n - 1].x, T[n - 1].y, T[n - 1].z], c1 * 3);
  depthColor(-P[0].z, c); col.set([c.r, c.g, c.b], c0 * 3); depthColor(-P[n - 1].z, c); col.set([c.r, c.g, c.b], c1 * 3);
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < segments; k++) {
    const a = i * segments + k, b = i * segments + ((k + 1) % segments), cc = a + segments, d = b + segments;
    idx.push(a, cc, b, b, cc, d);
  }
  for (let k = 0; k < segments; k++) { idx.push(c0, (k + 1) % segments, k); const base = (n - 1) * segments; idx.push(c1, base + k, base + ((k + 1) % segments)); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function Tubes() {
  const tubes = useAtlas((s) => s.recon?.tubes ?? null);
  const scale = useAtlas((s) => s.tubeRadius);
  const selection = useAtlas((s) => s.selection);
  const minVisible = useAtlas((s) => s.minVisibleEvents);
  const geoms = useMemo(() => (tubes ?? []).map((t: Tube) => tubeGeometry(t.points, t.radii, scale)), [tubes, scale]);
  const mat = useMemo(() => rimMaterial({ opacity: 0.95, emissive: 0.22, rim: 1.0 }), []);
  const matSel = useMemo(() => rimMaterial({ opacity: 1, color: PALETTE.selected, emissive: 0.4 }), []);
  useEffect(() => () => geoms.forEach((g) => g.dispose()), [geoms]);
  if (!tubes) return null;
  return (
    <group name="tubes">
      {tubes.map((t, i) => t.n_events >= minVisible && (
        <mesh key={t.id} geometry={geoms[i]} renderOrder={31} onClick={select("tube", t.id)}
          material={selection?.kind === "tube" && selection.id === t.id ? matSel : mat}
          onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = "pointer"; }}
          onPointerOut={() => (document.body.style.cursor = "")} />
      ))}
    </group>
  );
}

export function Planes() {
  const planes = useAtlas((s) => s.recon?.planes ?? null);
  const selection = useAtlas((s) => s.selection);
  const items = useMemo(() => (planes ?? []).map((p: Plane) => {
    const poly = p.polygon, n = poly.length;
    const c = poly.reduce((a, q) => [a[0] + q[0] / n, a[1] + q[1] / n, a[2] + q[2] / n], [0, 0, 0]);
    const pos = [c, ...poly].flat(), idx: number[] = [];
    for (let i = 0; i < n; i++) idx.push(0, i + 1, ((i + 1) % n) + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const edge = new THREE.BufferGeometry().setFromPoints([...poly, poly[0]].map((q) => new THREE.Vector3(q[0], q[1], q[2])));
    return { p, g, edge };
  }), [planes]);
  if (!planes) return null;
  return (
    <group name="estimated-planes">
      {items.map(({ p, g, edge }) => {
        const sel = selection?.kind === "plane" && selection.id === p.id;
        const op = p.confidence === "low" ? 0.14 : 0.26;
        return (
          <group key={p.id}>
            <mesh geometry={g} renderOrder={32} onClick={select("plane", p.id)}>
              <meshStandardMaterial color={sel ? PALETTE.selected : PALETTE.plane} transparent opacity={sel ? 0.5 : op}
                side={THREE.DoubleSide} depthWrite={false} roughness={0.6} />
            </mesh>
            <line>
              <primitive object={edge} attach="geometry" />
              <lineDashedMaterial color={sel ? PALETTE.selected : "#dfe6ff"} transparent opacity={0.55} dashSize={3} gapSize={2} />
            </line>
          </group>
        );
      })}
    </group>
  );
}
