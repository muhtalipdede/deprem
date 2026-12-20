"use client";
// Story mode scene: catalogued events of one sequence replayed in log-time.
// Sizes follow magnitude, colours follow depth; waves are illustrative except the mainshock's P/S fronts,
// which use simple average crustal velocities and are labelled as such.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { depthColor, depthLUT } from "@/lib/colors";
import { rumble } from "@/lib/sound";
import { secToU, upperBound, uToSec, useStory, type SequenceData, type SequenceMeta } from "@/lib/story";
import { useAtlas } from "@/lib/store";
import { SETTINGS } from "@/lib/tectonics";
import StressLayer from "./Stress";

export const VP = 6.0, VS = 3.5; // km/s, average crust (simplified, homogeneous)
const FLASH_U = 0.08;

// ---------------------------------------------------------------- events
const evVert = /* glsl */ `
attribute float aU; attribute float aMag; attribute float aFlags;
uniform float uNow; uniform float uScale; uniform float uOrtho; uniform float uPhase;
varying float vDepth; varying float vFlash; varying float vFixed; varying float vPre; varying float vVis;
void main() {
  float age = uNow - aU;
  vVis = age >= 0.0 ? 1.0 : 0.0;
  vDepth = -position.z; vFixed = mod(aFlags, 2.0) > 0.5 ? 1.0 : 0.0; vPre = aU < 0.0 ? 1.0 : 0.0;
  vFlash = vVis * exp(-age / ${FLASH_U.toFixed(3)}) * (0.35 + 0.65 * smoothstep(1.5, 4.5, aMag));
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float r = 0.3 * pow(10.0, 0.25 * aMag) * (1.0 + 2.2 * vFlash);
  float px = uOrtho > 0.5 ? r * uScale : r * uScale / max(-mv.z, 1.0);
  gl_PointSize = vVis > 0.5 ? clamp(px, 3.0, 140.0) : 0.0;
}`;
const evFrag = /* glsl */ `
uniform sampler2D uLUT; uniform float uPhase;
varying float vDepth; varying float vFlash; varying float vFixed; varying float vPre; varying float vVis;
void main() {
  if (vVis < 0.5) discard;
  vec2 c = gl_PointCoord - 0.5; float r = length(c);
  if (r > 0.5) discard;
  vec3 col = texture2D(uLUT, vec2(clamp(vDepth / 60.0, 0.0, 1.0), 0.5)).rgb;
  if (uPhase > 0.5) col = vPre > 0.5 ? vec3(0.35, 0.82, 1.0) : vec3(1.0, 0.62, 0.22);
  float core = smoothstep(0.5, 0.18, r);
  float a = core;
  if (vFixed > 0.5) a *= mix(1.0, smoothstep(0.16, 0.3, r), 0.75);
  col = mix(col, vec3(1.0, 0.97, 0.9), vFlash * 0.85);
  gl_FragColor = vec4(col * (1.0 + 1.6 * vFlash), a * (0.78 + 0.22 * vFlash));
}`;

function StoryEvents({ data }: { data: SequenceData }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(data.n * 3);
    for (let i = 0; i < data.n; i++) { pos[i * 3] = data.x[i]; pos[i * 3 + 1] = data.y[i]; pos[i * 3 + 2] = data.z[i]; }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aU", new THREE.BufferAttribute(data.u, 1));
    g.setAttribute("aMag", new THREE.BufferAttribute(data.mag, 1));
    g.setAttribute("aFlags", new THREE.BufferAttribute(Float32Array.from(data.flags), 1));
    return g;
  }, [data]);
  const uniforms = useMemo(() => ({ uNow: { value: -10 }, uScale: { value: 500 }, uOrtho: { value: 0 }, uPhase: { value: 0 }, uLUT: { value: depthLUT() } }), []);
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: evVert, fragmentShader: evFrag, uniforms, transparent: true,
    depthWrite: false, depthTest: true }), [uniforms]);
  useEffect(() => () => { geom.dispose(); mat.dispose(); }, [geom, mat]);
  useFrame(() => {
    const st = useStory.getState();
    uniforms.uNow.value = st.u;
    uniforms.uPhase.value = st.colorMode === "phase" ? 1 : 0;
    if (camera instanceof THREE.PerspectiveCamera) {
      uniforms.uOrtho.value = 0;
      uniforms.uScale.value = size.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    } else {
      uniforms.uOrtho.value = 1; uniforms.uScale.value = (camera as THREE.OrthographicCamera).zoom;
    }
  });
  return (
    <points geometry={geom} material={mat} frustumCulled={false} renderOrder={70} name="story-events" />
  );
}

// ---------------------------------------------------------------- illustrative energy shells (one per larger event)
const shellVert = /* glsl */ `
attribute vec3 iCenter; attribute float iU; attribute float iMag;
uniform float uNow; uniform float uExag;
varying float vAlpha; varying float vZ; varying vec3 vN; varying vec3 vV; varying float vDepth;
void main() {
  float age = uNow - iU;
  float dur = 0.25 + 0.06 * max(iMag - 3.0, 0.0);
  float p = age / dur;
  if (age < 0.0 || p >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAlpha = 0.0; return; }
  float R = 3.0 * pow(10.0, 0.3 * (iMag - 2.0)) * (1.0 - pow(1.0 - p, 3.0));
  vec3 local = position * R;
  vec3 world = vec3(iCenter.xy + local.xy, iCenter.z + local.z / uExag);
  vZ = world.z; vDepth = -iCenter.z;
  vAlpha = pow(1.0 - p, 1.6);
  vec4 mv = modelViewMatrix * vec4(world, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const shellFrag = /* glsl */ `
uniform sampler2D uLUT;
varying float vAlpha; varying float vZ; varying vec3 vN; varying vec3 vV; varying float vDepth;
void main() {
  if (vAlpha <= 0.0 || vZ > 0.0) discard;
  float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  vec3 col = mix(texture2D(uLUT, vec2(clamp(vDepth / 60.0, 0.0, 1.0), 0.5)).rgb, vec3(1.0), 0.35);
  gl_FragColor = vec4(col, (0.04 + rim * 0.75) * vAlpha);
}`;
const ringVert = /* glsl */ `
attribute vec3 iCenter; attribute float iU; attribute float iMag;
uniform float uNow;
varying float vAlpha;
void main() {
  float age = uNow - iU;
  float dur = 0.25 + 0.06 * max(iMag - 3.0, 0.0);
  float p = age / dur;
  float R = 3.0 * pow(10.0, 0.3 * (iMag - 2.0)) * (1.0 - pow(1.0 - p, 3.0));
  float d = -iCenter.z;
  float rs = sqrt(max(R * R - d * d, 0.0));
  if (age < 0.0 || p >= 1.0 || rs <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAlpha = 0.0; return; }
  vAlpha = pow(1.0 - p, 1.3);
  vec3 world = vec3(iCenter.xy + position.xy * rs, 0.15);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
}`;
const ringFrag = /* glsl */ `
uniform vec3 uColor; varying float vAlpha;
void main() { if (vAlpha <= 0.0) discard; gl_FragColor = vec4(uColor, vAlpha * 0.75); }`;

function instanced(base: THREE.BufferGeometry, rows: { x: number; y: number; z: number; u: number; m: number }[]) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  if (base.getAttribute("normal")) g.setAttribute("normal", base.getAttribute("normal"));
  const c = new Float32Array(rows.length * 3), u = new Float32Array(rows.length), m = new Float32Array(rows.length);
  rows.forEach((r, i) => { c.set([r.x, r.y, r.z], i * 3); u[i] = r.u; m[i] = r.m; });
  g.setAttribute("iCenter", new THREE.InstancedBufferAttribute(c, 3));
  g.setAttribute("iU", new THREE.InstancedBufferAttribute(u, 1));
  g.setAttribute("iMag", new THREE.InstancedBufferAttribute(m, 1));
  g.instanceCount = rows.length;
  return g;
}

function EnergyShells({ data, meta }: { data: SequenceData; meta: SequenceMeta }) {
  const exag = useAtlas((s) => s.exaggeration);
  const { shells, rings } = useMemo(() => {
    const thr = Math.max(3.0, (meta.mc_after ?? 2) + 1.2);
    const rows: { x: number; y: number; z: number; u: number; m: number }[] = [];
    for (let i = 0; i < data.n; i++) if (data.mag[i] >= thr) rows.push({ x: data.x[i], y: data.y[i], z: data.z[i], u: data.u[i], m: data.mag[i] });
    rows.sort((a, b) => b.m - a.m);
    const keep = rows.slice(0, 2000);
    return { shells: instanced(new THREE.IcosahedronGeometry(1, 3), keep), rings: instanced(new THREE.RingGeometry(0.93, 1, 96), keep.filter((r) => r.m >= 4)) };
  }, [data, meta]);
  const lut = useMemo(() => depthLUT(), []);
  const su = useMemo(() => ({ uNow: { value: -10 }, uExag: { value: 5 }, uLUT: { value: lut } }), [lut]);
  const ru = useMemo(() => ({ uNow: { value: -10 }, uColor: { value: new THREE.Color("#ffd27a") } }), []);
  const shellMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: shellVert, fragmentShader: shellFrag, uniforms: su, transparent: true,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), [su]);
  const ringMat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: ringVert, fragmentShader: ringFrag, uniforms: ru, transparent: true,
    depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }), [ru]);
  useEffect(() => () => { shells.dispose(); rings.dispose(); }, [shells, rings]);
  useFrame(() => { const u = useStory.getState().u; su.uNow.value = u; su.uExag.value = exag; ru.uNow.value = u; });
  return (
    <>
      <mesh geometry={shells} material={shellMat} frustumCulled={false} renderOrder={72} />
      <mesh geometry={rings} material={ringMat} frustumCulled={false} renderOrder={90} />
    </>
  );
}

// ---------------------------------------------------------------- mainshock: P/S fronts, beam, rupture size
function frontMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `varying vec3 vN; varying vec3 vV; varying float vZ;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vZ = w.z; vec4 mv = viewMatrix * w;
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uOpacity; varying vec3 vN; varying vec3 vV; varying float vZ;
      void main() { if (vZ > 0.0) discard; float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.5);
        gl_FragColor = vec4(uColor, uOpacity * (0.06 + 0.94 * rim)); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}

function Mainshock({ meta }: { meta: SequenceMeta }) {
  const exag = useAtlas((s) => s.exaggeration);
  const m = meta.mainshock;
  const p = useRef<THREE.Mesh>(null), s = useRef<THREE.Mesh>(null), pr = useRef<THREE.Mesh>(null), sr = useRef<THREE.Mesh>(null);
  const beam = useRef<THREE.Mesh>(null), sheet = useRef<THREE.Mesh>(null), star = useRef<THREE.Mesh>(null);
  const R = meta.window.radius_km * 1.4;
  const rup = meta.rupture_estimate;
  const sheetGeom = useMemo(() => {
    if (!rup || !rup.strike_reliable) return null;
    const L = rup.length_km, W = Math.min(rup.width_km, 30);
    const a = THREE.MathUtils.degToRad(rup.strike_deg);
    const dx = Math.sin(a) * L / 2, dy = Math.cos(a) * L / 2;
    const [cx, cy] = rup.center_xy_km;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([cx - dx, cy - dy, 0, cx + dx, cy + dy, 0, cx + dx, cy + dy, -W, cx - dx, cy - dy, -W], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
  }, [rup]);
  useFrame(() => {
    const st = useStory.getState();
    const t = uToSec(st.u);
    const set = (ref: React.RefObject<THREE.Mesh | null>, r: number, ring: boolean) => {
      const o = ref.current; if (!o) return;
      const d = m.depth_km;
      const rs = ring ? Math.sqrt(Math.max(r * r - d * d, 0)) : r;
      o.visible = t > 0 && r < R && rs > 0;
      if (!o.visible) return;
      if (ring) o.scale.set(rs, rs, 1); else o.scale.set(r, r, r / exag);
      const fade = 1 - r / R;
      if (ring) (o.material as THREE.MeshBasicMaterial).opacity = 0.85 * fade;
      else (o.material as THREE.ShaderMaterial).uniforms.uOpacity.value = 0.9 * fade;
    };
    set(p, VP * t, false); set(s, VS * t, false); set(pr, VP * t, true); set(sr, VS * t, true);
    if (beam.current) beam.current.visible = st.u >= 0;
    if (star.current) {
      star.current.visible = st.u >= 0;
      const k = Math.exp(-Math.max(st.u, 0) / 0.25);
      const sc = 2 + 7 * k; star.current.scale.set(sc, sc, sc / exag);
      (star.current.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * k;
    }
    if (sheet.current) {
      sheet.current.visible = st.u >= 0 && !(st.showStress && st.stress);
      (sheet.current.material as THREE.MeshBasicMaterial).opacity = 0.22 * Math.min(1, Math.max(st.u, 0) / 0.6);
    }
  });
  const pMat = useMemo(() => frontMaterial("#8fd3ff"), []), sMat = useMemo(() => frontMaterial("#ff9a3c"), []);
  return (
    <group>
      <mesh ref={p} position={[m.x_km, m.y_km, -m.depth_km]} visible={false} renderOrder={74} material={pMat}>
        <sphereGeometry args={[1, 64, 40]} />
      </mesh>
      <mesh ref={s} position={[m.x_km, m.y_km, -m.depth_km]} visible={false} renderOrder={74} material={sMat}>
        <sphereGeometry args={[1, 64, 40]} />
      </mesh>
      <mesh ref={pr} position={[m.x_km, m.y_km, 0.2]} visible={false} renderOrder={91}>
        <ringGeometry args={[0.97, 1, 128]} />
        <meshBasicMaterial color="#8fd3ff" transparent depthWrite={false} depthTest={false} />
      </mesh>
      <mesh ref={sr} position={[m.x_km, m.y_km, 0.2]} visible={false} renderOrder={91}>
        <ringGeometry args={[0.95, 1, 128]} />
        <meshBasicMaterial color="#ff9a3c" transparent depthWrite={false} depthTest={false} />
      </mesh>
      <mesh ref={beam} position={[m.x_km, m.y_km, -m.depth_km / 2]} rotation={[Math.PI / 2, 0, 0]} visible={false} renderOrder={80}>
        <cylinderGeometry args={[0.35, 0.35, m.depth_km, 8, 1, true]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.8} depthWrite={false} />
      </mesh>
      <mesh ref={star} position={[m.x_km, m.y_km, -m.depth_km]} visible={false} renderOrder={81}>
        <sphereGeometry args={[0.5, 24, 16]} />
        <meshBasicMaterial color={depthColor(m.depth_km).lerp(new THREE.Color("#ffffff"), 0.6)} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      {sheetGeom && (
        <mesh ref={sheet} geometry={sheetGeom} visible={false} renderOrder={60}>
          <meshBasicMaterial color="#ff6a3d" transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

// ---------------------------------------------------------------- player, camera and shake
function Player() {
  const prevU = useRef<number | null>(null);
  useFrame((_, dt) => {
    const st = useStory.getState();
    const d = st.data;
    if (!d) return;
    let u = st.u;
    if (st.playing) {
      const near = Math.abs(uToSec(u)) < 150 ? 0.3 : 1; // slow down around the mainshock so the wave fronts can be followed
      u = Math.min(st.uMax, u + 0.17 * st.speed * near * Math.min(dt, 0.1));
      const patch: any = { u };
      if (u >= st.uMax) patch.playing = false;
      st.set(patch);
    }
    const pu = prevU.current;
    prevU.current = u;
    if (pu == null || u <= pu) return;
    // events crossed during this frame
    const i0 = upperBound(d.u, pu), i1 = upperBound(d.u, u);
    if (i1 <= i0) return;
    let best = -1, bm = -9;
    for (let i = i0; i < i1; i++) if (d.mag[i] > bm) { bm = d.mag[i]; best = i; }
    if (best >= 0 && bm >= 4.5 && i1 - i0 < 400) st.set({ shock: { mag: bm, at: performance.now() } });
    if (st.sound && i1 - i0 < 400) {
      const mags: number[] = [];
      for (let i = i0; i < i1; i++) mags.push(d.mag[i]);
      mags.sort((a, b) => b - a);
      mags.slice(0, 4).forEach((mg) => rumble(mg));
    }
  });
  return null;
}

function StoryCamera({ meta }: { meta: SequenceMeta }) {
  const controls = useThree((s) => s.controls) as any;
  const camera = useThree((s) => s.camera);
  const exag = useAtlas((s) => s.exaggeration);
  const fly = useRef<{ fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; t: number } | null>(null);
  const shakeOff = useRef(new THREE.Vector3());
  const userBusy = useRef(false);
  const intro = useStory((s) => s.intro);
  useEffect(() => {
    if (!controls) return;
    const [cx, cy] = meta.center_xy_km;
    const R = meta.window.radius_km;
    const target = new THREE.Vector3(cx, cy, -Math.min(meta.mainshock.depth_km, 20) * exag);
    // the wide intro view is pulled toward central Anatolia (TR-LCC origin) so it does not run off the map edge
    if (intro) { target.x *= 0.55; target.y *= 0.55; }
    const aspect = camera instanceof THREE.PerspectiveCamera ? camera.aspect : 1.6;
    // intro: a wide, steeper view that shows the plates around the sequence; then fly in
    const dist = (intro ? 1150 : 3.3 * R + 60 * exag) * (aspect < 1 ? Math.pow(1 / aspect, 0.8) : 1);
    const dir = intro ? new THREE.Vector3(-0.12, -0.62, 0.78) : new THREE.Vector3(-0.28, -0.74, 0.62);
    const pos = target.clone().add(dir.normalize().multiplyScalar(dist));
    fly.current = { fromP: camera.position.clone(), toP: pos, fromT: controls.target.clone(), toT: target, t: 0 };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.id, controls, intro]);
  useEffect(() => {
    if (!controls) return;
    const start = () => { userBusy.current = true; fly.current = null; };
    const end = () => { userBusy.current = false; };
    controls.addEventListener("start", start); controls.addEventListener("end", end);
    return () => { controls.removeEventListener("start", start); controls.removeEventListener("end", end); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.id, controls]);
  const size = useThree((s) => s.size);
  useEffect(() => {
    // shift the rendered view down so the scene centre sits above the replay bar at the bottom
    const cam = camera as THREE.PerspectiveCamera;
    if (!cam.setViewOffset) return;
    const frac = size.width < 768 ? 0.2 : 0.14;
    cam.setViewOffset(size.width, size.height, 0, size.height * frac, size.width, size.height);
    cam.updateProjectionMatrix();
    return () => { cam.clearViewOffset(); cam.updateProjectionMatrix(); };
  }, [camera, size.width, size.height]);
  useFrame((_, dt) => {
    if (!controls) return;
    // undo last frame's shake before anything else moves the camera
    camera.position.sub(shakeOff.current); controls.target.sub(shakeOff.current); shakeOff.current.set(0, 0, 0);
    const f = fly.current;
    if (f) {
      f.t = Math.min(1, f.t + dt / 1.6);
      const k = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2;
      camera.position.lerpVectors(f.fromP, f.toP, k); controls.target.lerpVectors(f.fromT, f.toT, k);
      if (f.t >= 1) fly.current = null;
    } else {
      const st = useStory.getState();
      if (st.playing && st.cinematic && !userBusy.current) {
        const tgt = controls.target as THREE.Vector3;
        const off = camera.position.clone().sub(tgt);
        off.applyAxisAngle(new THREE.Vector3(0, 0, 1), dt * 0.045);
        camera.position.copy(tgt).add(off);
      }
    }
    const sh = useStory.getState().shock;
    if (sh) {
      const age = (performance.now() - sh.at) / 1000;
      if (age < 2.2) {
        const dist = camera.position.distanceTo(controls.target);
        const A = Math.min(0.035, 0.004 * 10 ** (0.5 * (sh.mag - 6))) * dist * Math.exp(-2.2 * age);
        shakeOff.current.set((Math.random() - 0.5) * A, (Math.random() - 0.5) * A, (Math.random() - 0.5) * A * 0.6);
        camera.position.add(shakeOff.current); controls.target.add(shakeOff.current);
      }
    }
    controls.update?.();
  });
  return null;
}

function BoundaryHighlight({ meta }: { meta: SequenceMeta }) {
  const intro = useStory((s) => s.intro);
  const ref = useRef<THREE.Mesh>(null);
  const plates = useAtlas((s) => s.assets.plates);
  const geom = useMemo(() => {
    // the PB2002 boundary between the two plates named for this setting, within 450 km of the epicentre
    const pair = SETTINGS[meta.id]?.pair;
    if (!pair || !plates) return null;
    const [cx, cy] = meta.center_xy_km;
    const parts: THREE.BufferGeometry[] = [];
    for (const b of plates.boundaries) {
      if (!((b.a === pair[0] && b.b === pair[1]) || (b.a === pair[1] && b.b === pair[0]))) continue;
      const pts = (b.xy as number[][]).filter(([x, y]) => Math.hypot(x - cx, y - cy) <= 450).map(([x, y]) => new THREE.Vector3(x, y, 2.5));
      if (pts.length >= 2) parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 4, 2.2, 6, false));
    }
    if (!parts.length) return null;
    return mergeGeometries(parts);
  }, [meta.id, meta.center_xy_km, plates]);
  useEffect(() => () => geom?.dispose(), [geom]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.visible = intro;
    (ref.current.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * Math.sin(clock.elapsedTime * 3);
  });
  if (!geom) return null;
  return (
    <mesh ref={ref} geometry={geom} renderOrder={95}>
      <meshBasicMaterial color="#f2c6ff" transparent depthWrite={false} depthTest={false} toneMapped={false} />
    </mesh>
  );
}

export default function StoryScene() {
  const meta = useStory((s) => s.active);
  const data = useStory((s) => s.data);
  if (!meta || !data) return null;
  return (
    <>
      <Player />
      <StoryCamera meta={meta} />
      <StoryEvents data={data} />
      <EnergyShells data={data} meta={meta} />
      <Mainshock meta={meta} />
      <BoundaryHighlight meta={meta} />
      <StressLayer />
    </>
  );
}

export function storyLabelItems(meta: SequenceMeta | null, lang: "tr" | "en") {
  if (!meta) return [];
  const out = meta.major_events.filter((e) => e.magnitude >= 5.8).slice(0, 8).map((e, i) => ({
    id: `story-${meta.id}-${i}`, x: e.x_km, y: e.y_km, z: 0.5,
    text: `M${e.magnitude.toFixed(1)} · ${e.depth_km.toFixed(0)} km${e.depth_fixed ? "*" : ""}`, cls: "story", dy: -14,
    uMin: secToU(e.dt_s),
  }));
  return out;
}
