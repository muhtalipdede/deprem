"use client";
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { bboxToXY } from "@/lib/projection";
import { useAtlas, type ViewName } from "@/lib/store";
import { useExtent } from "./Guides";

export function viewPose(name: ViewName, ext: ReturnType<typeof bboxToXY>, exag: number) {
  const cx = (ext.xmin + ext.xmax) / 2, cy = (ext.ymin + ext.ymax) / 2;
  const W = Math.max(ext.xmax - ext.xmin, (ext.ymax - ext.ymin) * 1.6);
  const midZ = -12 * exag;
  const target = new THREE.Vector3(cx, cy, midZ);
  const dir: Record<ViewName, [number, number, number]> = {
    default: [-0.07, -0.81, 0.58], top: [0, -0.001, 1], side: [0, -1, 0.02], iso: [-0.577, -0.577, 0.577], under: [0.07, -0.78, -0.62],
  };
  // distance grows with the horizontal extent and with the exaggerated depth range
  const dist = 0.92 * W + 2.2 * exag * 30;
  const pos = target.clone().add(new THREE.Vector3(...dir[name]).normalize().multiplyScalar(name === "top" ? dist * 1.1 : dist));
  return { pos, target, W };
}

export default function CameraRig() {
  const mode = useAtlas((s) => s.cameraMode);
  const view = useAtlas((s) => s.view);
  const exag = useAtlas((s) => s.exaggeration);
  const ext = useExtent();
  const controls = useRef<OrbitControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const anim = useRef<{ fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; t: number; zoomTo?: number; zoomFrom?: number } | null>(null);
  const first = useRef(true);
  const pending = useRef<{ name: ViewName; instant: boolean } | null>(null);

  const goTo = (name: ViewName, instant = false) => {
    const c = controls.current;
    if (!c) return;
    const { pos, target, W } = viewPose(name, ext, exag);
    const zoomTo = camera instanceof THREE.OrthographicCamera ? size.width / (W * 1.15) : undefined;
    if (instant) {
      camera.position.copy(pos); c.target.copy(target);
      if (zoomTo && camera instanceof THREE.OrthographicCamera) { camera.zoom = zoomTo; camera.updateProjectionMatrix(); }
      c.update(); return;
    }
    anim.current = { fromP: camera.position.clone(), toP: pos, fromT: c.target.clone(), toT: target, t: 0,
      zoomTo, zoomFrom: camera instanceof THREE.OrthographicCamera ? camera.zoom : undefined };
  };

  useEffect(() => { pending.current = { name: view.name, instant: first.current }; first.current = false; }, [view.n, view.name, ext.xmin, ext.xmax, ext.ymin, ext.ymax]);
  useEffect(() => { pending.current = { name: useAtlas.getState().view.name, instant: true }; }, [mode]);

  useFrame((_, dt) => {
    if (pending.current && controls.current) { goTo(pending.current.name, pending.current.instant); pending.current = null; }
    const a = anim.current, c = controls.current;
    if (!a || !c) return;
    a.t = Math.min(1, a.t + dt / 1.1);
    const k = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2;
    camera.position.lerpVectors(a.fromP, a.toP, k);
    c.target.lerpVectors(a.fromT, a.toT, k);
    if (a.zoomTo && a.zoomFrom && camera instanceof THREE.OrthographicCamera) {
      camera.zoom = a.zoomFrom + (a.zoomTo - a.zoomFrom) * k; camera.updateProjectionMatrix();
    }
    c.update();
    if (a.t >= 1) anim.current = null;
  });

  return (
    <>
      {mode === "perspective"
        ? <PerspectiveCamera makeDefault fov={38} near={1} far={60000} position={[0, -2000, 1400]} up={[0, 0, 1]} />
        : <OrthographicCamera makeDefault near={-50000} far={50000} zoom={0.5} position={[0, -2000, 1400]} up={[0, 0, 1]} />}
      <OrbitControls ref={controls as any} makeDefault enableDamping dampingFactor={0.08} screenSpacePanning
        minDistance={5} maxDistance={20000} zoomSpeed={0.9} rotateSpeed={0.7}
        onStart={() => (anim.current = null)} />
    </>
  );
}
