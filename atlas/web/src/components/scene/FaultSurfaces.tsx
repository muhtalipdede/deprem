"use client";
// Fault surfaces modelled from GEM traces plus the dip and seismogenic depths GEM reports for each fault.
// Dip direction follows the GEM/Aki-Richards right-hand rule (dips to the right of the trace direction).
// Moving stripes show the slip sense from the GEM rake, at a speed scaled from the GEM net slip rate.
// These are models, not observations, and the legend says so.
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useAtlas } from "@/lib/store";

export const SLIP_COLORS: Record<string, string> = {
  strike: "#4fd8ff", normal: "#5dffa8", reverse: "#ff5fd2",
};
export function slipClass(t: string | null | undefined): "strike" | "normal" | "reverse" {
  const s = (t ?? "").toLowerCase();
  if (s.includes("reverse") || s.includes("thrust")) return "reverse";
  if (s === "normal" || (s.includes("normal") && !s.startsWith("dextral") && !s.startsWith("sinistral"))) return "normal";
  return "strike";
}

const vert = /* glsl */ `
attribute float aAlong; attribute float aDown; attribute float aRate; attribute float aRake; attribute vec3 aColor;
varying float vAlong; varying float vDown; varying float vRate; varying float vRake; varying vec3 vColor; varying vec3 vN; varying vec3 vV;
void main() {
  vAlong = aAlong; vDown = aDown; vRate = aRate; vRake = aRake; vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const frag = /* glsl */ `
uniform float uTime; uniform float uOpacity;
varying float vAlong; varying float vDown; varying float vRate; varying float vRake; varying vec3 vColor; varying vec3 vN; varying vec3 vV;
void main() {
  float r = radians(vRake);
  // slip vector in (along-strike km, down-dip km) coordinates; stripes drift along it
  vec2 s = vec2(cos(r), -sin(r));
  vec2 q = vec2(vAlong, vDown);
  float speed = 0.6 + 2.2 * clamp(log(1.0 + vRate) / log(31.0), 0.0, 1.0);
  float phase = dot(q, s) / 6.0 - uTime * speed * 0.35;
  float stripe = smoothstep(0.44, 0.5, abs(fract(phase) - 0.5));
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
  float depthFade = 1.0 - 0.65 * clamp(vDown / 25.0, 0.0, 1.0);
  float a = uOpacity * depthFade * (0.12 + 0.28 * rim + 0.5 * stripe);
  gl_FragColor = vec4(vColor * (1.0 + 0.8 * stripe), a);
}`;

export function buildFaultSurfaces(faults: any[]) {
  const pos: number[] = [], nor: number[] = [], along: number[] = [], down: number[] = [], rate: number[] = [], rake: number[] = [], col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (const f of faults) {
    // subduction interfaces (Hellenic, Cyprus arcs) are shallow-dipping megathrusts hundreds of km wide; drawn as traces only
    if ((f.slip_type ?? "").startsWith("Subduction")) continue;
    const dip = f.dip ?? 90, up = f.upper_seis_depth_km ?? 0, lo = f.lower_seis_depth_km ?? 15;
    if (!(lo > up)) continue;
    const h = (lo - up) / Math.tan(THREE.MathUtils.degToRad(Math.min(Math.max(dip, 10), 90)));
    c.set(SLIP_COLORS[slipClass(f.slip_type)]);
    for (const ln of f.lines as number[][][]) {
      if (ln.length < 2) continue;
      const base = pos.length / 3;
      let acc = 0;
      for (let i = 0; i < ln.length; i++) {
        const a = ln[Math.max(0, i - 1)], b = ln[Math.min(ln.length - 1, i + 1)];
        let tx = b[0] - a[0], ty = b[1] - a[1];
        const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        const dx = ty, dy = -tx; // right of the trace direction
        if (i > 0) acc += Math.hypot(ln[i][0] - ln[i - 1][0], ln[i][1] - ln[i - 1][1]);
        const x = ln[i][0], y = ln[i][1];
        // surface normal of the dipping plane
        const n = new THREE.Vector3(dx * (lo - up), dy * (lo - up), h).normalize();
        pos.push(x + dx * 0, y + dy * 0, -up, x + dx * h, y + dy * h, -lo);
        nor.push(n.x, n.y, n.z, n.x, n.y, n.z);
        along.push(acc, acc); down.push(0, Math.hypot(h, lo - up));
        rate.push(f.net_slip_rate_mm_yr ?? 1, f.net_slip_rate_mm_yr ?? 1);
        rake.push(f.rake ?? 0, f.rake ?? 0);
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (i < ln.length - 1) { const k = base + i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aAlong", new THREE.Float32BufferAttribute(along, 1));
  g.setAttribute("aDown", new THREE.Float32BufferAttribute(down, 1));
  g.setAttribute("aRate", new THREE.Float32BufferAttribute(rate, 1));
  g.setAttribute("aRake", new THREE.Float32BufferAttribute(rake, 1));
  g.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export default function FaultSurfaces({ opacity = 0.6 }: { opacity?: number }) {
  const f = useAtlas((s) => s.assets.faults);
  const geom = useMemo(() => (f ? buildFaultSurfaces(f.faults) : null), [f]);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: opacity } }), [opacity]);
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), [uniforms]);
  useEffect(() => () => { geom?.dispose(); mat.dispose(); }, [geom, mat]);
  useFrame((_, dt) => { uniforms.uTime.value += dt; });
  if (!geom) return null;
  return <mesh geometry={geom} material={mat} renderOrder={35} frustumCulled={false} name="fault-surfaces" />;
}
