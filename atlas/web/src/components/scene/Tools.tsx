"use client";
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { toLonLat } from "@/lib/projection";
import { useAtlas } from "@/lib/store";

/** Invisible sea-level plane that receives clicks for the cross-section and bounding-box tools. */
export function PickPlane() {
  const tool = useAtlas((s) => s.tool);
  if (tool === "none") return null;
  return (
    <mesh position={[0, 0, 0]} renderOrder={0} name="pick-plane"
      onClick={(e) => {
        e.stopPropagation();
        const s = useAtlas.getState();
        const p: [number, number] = [e.point.x, e.point.y];
        const pts = [...s.toolPts, p];
        if (pts.length < 2) { s.set({ toolPts: pts }); return; }
        if (s.tool === "section") {
          s.set({ tool: "none", toolPts: [], section: { a: pts[0], b: pts[1], width: s.section?.width ?? 20, clip: false } });
        } else {
          const ll = pts.map(([x, y]) => toLonLat(x, y));
          const bb: [number, number, number, number] = [Math.min(ll[0][0], ll[1][0]), Math.min(ll[0][1], ll[1][1]),
            Math.max(ll[0][0], ll[1][0]), Math.max(ll[0][1], ll[1][1])];
          s.set({ tool: "none", toolPts: [], customBbox: bb, region: "custom" });
          s.requestView("default");
        }
      }}>
      <planeGeometry args={[6000, 6000]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

export function ToolMarkers() {
  const pts = useAtlas((s) => s.toolPts);
  return (
    <group>
      {pts.map((p, i) => (
        <mesh key={i} position={[p[0], p[1], 0.5]}>
          <sphereGeometry args={[6, 16, 16]} />
          <meshBasicMaterial color="#ffd36b" />
        </mesh>
      ))}
    </group>
  );
}

/** Section trace on the surface, its width band, and an optional global clipping plane. */
export function SectionOverlay({ depth }: { depth: number }) {
  const section = useAtlas((s) => s.section);
  const exag = useAtlas((s) => s.exaggeration);
  const gl = useThree((s) => s.gl);
  const geo = useMemo(() => {
    if (!section) return null;
    const [ax, ay] = section.a, [bx, by] = section.b;
    const L = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / L, ny = (bx - ax) / L, w = section.width / 2;
    const band = new THREE.BufferGeometry();
    band.setAttribute("position", new THREE.Float32BufferAttribute([
      ax + nx * w, ay + ny * w, 0.3, bx + nx * w, by + ny * w, 0.3, bx - nx * w, by - ny * w, 0.3,
      ax + nx * w, ay + ny * w, 0.3, bx - nx * w, by - ny * w, 0.3, ax - nx * w, ay - ny * w, 0.3], 3));
    const curtain = new THREE.BufferGeometry();
    curtain.setAttribute("position", new THREE.Float32BufferAttribute([
      ax, ay, 0, bx, by, 0, bx, by, -depth, ax, ay, 0, bx, by, -depth, ax, ay, -depth], 3));
    const line = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(ax, ay, 0.6), new THREE.Vector3(bx, by, 0.6)]);
    return { band, curtain, line, n: new THREE.Vector3(nx, ny, 0), a: new THREE.Vector3(ax, ay, 0) };
  }, [section, depth]);
  useEffect(() => {
    if (section?.clip && geo) {
      // keep the half-space on the +normal side (the viewer typically looks from the south)
      gl.clippingPlanes = [new THREE.Plane().setFromNormalAndCoplanarPoint(geo.n.clone().negate(), geo.a)];
    } else gl.clippingPlanes = [];
    return () => { gl.clippingPlanes = []; };
  }, [section?.clip, geo, gl, exag]);
  if (!geo) return null;
  return (
    <group name="section">
      <mesh geometry={geo.band} renderOrder={40}><meshBasicMaterial color="#ffd36b" transparent opacity={0.12} depthWrite={false} side={THREE.DoubleSide} /></mesh>
      <mesh geometry={geo.curtain} renderOrder={41}><meshBasicMaterial color="#ffd36b" transparent opacity={0.05} depthWrite={false} side={THREE.DoubleSide} /></mesh>
      <line><primitive object={geo.line} attach="geometry" /><lineBasicMaterial color="#ffd36b" /></line>
    </group>
  );
}
