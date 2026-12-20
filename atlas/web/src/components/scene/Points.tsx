"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { depthLUT } from "@/lib/colors";
import { dateToDays, useAtlas } from "@/lib/store";

const vert = /* glsl */ `
attribute float aMag; attribute float aT; attribute float aFlags;
uniform vec2 uT; uniform vec2 uMag; uniform vec2 uDepth; uniform float uHideFixed; uniform float uSize; uniform float uPixelRatio;
uniform float uFadeDays;
varying float vDepth; varying float vAlpha; varying float vFixed;
#include <clipping_planes_pars_vertex>
void main() {
  float depth = -position.z;
  bool fixedD = mod(aFlags, 2.0) > 0.5;
  bool visible = aT >= uT.x && aT <= uT.y && aMag >= uMag.x && aMag <= uMag.y && depth >= uDepth.x && depth <= uDepth.y
    && !(fixedD && uHideFixed > 0.5);
  vDepth = depth; vFixed = fixedD ? 1.0 : 0.0;
  // newest events are brighter during timeline playback
  vAlpha = visible ? (uFadeDays > 0.0 ? mix(0.35, 1.0, clamp(1.0 - (uT.y - aT) / uFadeDays, 0.0, 1.0)) : 1.0) : 0.0;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  #include <clipping_planes_vertex>
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = visible ? uSize * uPixelRatio * (0.9 + 0.75 * max(aMag - 1.0, 0.0) + 0.12 * pow(max(aMag - 3.0, 0.0), 2.0)) : 0.0;
}`;

const frag = /* glsl */ `
uniform sampler2D uLUT; uniform float uOpacity;
varying float vDepth; varying float vAlpha; varying float vFixed;
#include <clipping_planes_pars_fragment>
void main() {
  #include <clipping_planes_fragment>
  if (vAlpha <= 0.0) discard;
  vec2 c = gl_PointCoord - 0.5; float r = length(c);
  if (r > 0.5) discard;
  vec3 col = texture2D(uLUT, vec2(clamp(vDepth / 150.0, 0.0, 1.0), 0.5)).rgb;
  float edge = smoothstep(0.5, 0.32, r);
  // fixed-depth solutions are drawn as hollow rings: their depth is not a measurement
  if (vFixed > 0.5) edge *= smoothstep(0.18, 0.3, r);
  gl_FragColor = vec4(col, edge * vAlpha * uOpacity);
}`;

export default function Points() {
  const pts = useAtlas((s) => s.points);
  const filters = useAtlas((s) => s.filters);
  const timeline = useAtlas((s) => s.timeline);
  const gl = useThree((s) => s.gl);
  const geom = useMemo(() => {
    if (!pts) return null;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(pts.n * 3);
    for (let i = 0; i < pts.n; i++) { pos[i * 3] = pts.x[i]; pos[i * 3 + 1] = pts.y[i]; pos[i * 3 + 2] = pts.z[i]; }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aMag", new THREE.BufferAttribute(pts.mag, 1));
    g.setAttribute("aT", new THREE.BufferAttribute(pts.t, 1));
    g.setAttribute("aFlags", new THREE.BufferAttribute(Float32Array.from(pts.flags), 1));
    g.computeBoundingSphere();
    return g;
  }, [pts]);
  const uniforms = useMemo(() => ({
    uT: { value: new THREE.Vector2(-1e9, 1e9) }, uMag: { value: new THREE.Vector2(0, 10) }, uDepth: { value: new THREE.Vector2(0, 1000) },
    uHideFixed: { value: 0 }, uSize: { value: 2.0 }, uPixelRatio: { value: 1 }, uLUT: { value: depthLUT() }, uOpacity: { value: 0.85 },
    uFadeDays: { value: 0 },
  }), []);
  const mat = useMemo(() => new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true,
    depthWrite: false, clipping: true }), [uniforms]);
  useEffect(() => () => geom?.dispose(), [geom]);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(() => {
    const u = uniforms;
    u.uPixelRatio.value = gl.getPixelRatio();
    const t0 = dateToDays(filters.start), t1 = dateToDays(filters.end) + 1;
    if (timeline.enabled) {
      const lo = timeline.mode === "cumulative" ? t0 : timeline.t - timeline.windowDays;
      u.uT.value.set(Math.max(lo, t0), Math.min(timeline.t, t1));
      u.uFadeDays.value = timeline.mode === "sliding" ? timeline.windowDays : 0;
    } else {
      u.uT.value.set(t0, t1); u.uFadeDays.value = 0;
    }
    u.uMag.value.set(filters.minMag, filters.maxMag);
    u.uDepth.value.set(filters.minDepth, filters.maxDepth);
    u.uHideFixed.value = filters.hideFixed ? 1 : 0;
  });
  if (!geom) return null;
  return (
    <points geometry={geom} material={mat} frustumCulled={false} renderOrder={5} name="hypocentres" />
  );
}
