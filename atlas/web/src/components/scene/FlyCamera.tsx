"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { routeCurve, useFly } from "@/lib/fly";
import { useAtlas } from "@/lib/store";

/** Moves the camera along the active route, underground, looking ahead. Dragging still orbits around the look point. */
export default function FlyCamera() {
  const route = useFly((s) => s.active);
  const controls = useThree((s) => s.controls) as any;
  const camera = useThree((s) => s.camera);
  const exag = useAtlas((s) => s.exaggeration);
  const c = useMemo(() => (route ? routeCurve(route) : null), [route]);
  const busy = useRef(false);
  useEffect(() => {
    if (!controls) return;
    const a = () => (busy.current = true), b = () => (busy.current = false);
    controls.addEventListener("start", a); controls.addEventListener("end", b);
    return () => { controls.removeEventListener("start", a); controls.removeEventListener("end", b); };
  }, [controls]);
  useFrame((_, dt) => {
    const st = useFly.getState();
    if (!c || !controls) return;
    let s = st.s;
    if (st.playing && !busy.current) {
      s = Math.min(c.length, s + st.speed * Math.min(dt, 0.1));
      st.set(s >= c.length ? { s, playing: false } : { s });
    }
    if (busy.current) return;
    const f = Math.min(1, s / c.length);
    const p = c.curve.getPointAt(f);
    const ahead = c.curve.getPointAt(Math.min(1, f + 30 / c.length));
    const tan = c.curve.getTangentAt(Math.min(f, 0.999));
    const z = -st.depth * exag;
    // camera slightly behind and to the side of the path, under ground, looking at a point ahead
    // chase camera: behind, to the south-ish side and a little above the surface, looking down into the fault zone ahead
    const side = new THREE.Vector3(-tan.y, tan.x, 0);
    if (side.y > 0) side.negate();
    const want = new THREE.Vector3(p.x - tan.x * 70, p.y - tan.y * 70, 14 * exag).addScaledVector(side, 45);
    camera.position.lerp(want, Math.min(1, dt * 2.5));
    (controls.target as THREE.Vector3).lerp(new THREE.Vector3(ahead.x, ahead.y, z), Math.min(1, dt * 2.5));
    controls.update?.();
  });
  return null;
}
