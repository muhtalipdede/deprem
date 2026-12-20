"use client";
import { useMemo } from "react";
import * as THREE from "three";
import { bboxToXY } from "@/lib/projection";
import { useAtlas } from "@/lib/store";

export function useExtent() {
  const region = useAtlas((s) => s.region);
  const custom = useAtlas((s) => s.customBbox);
  const manifest = useAtlas((s) => s.manifest);
  return useMemo(() => {
    const bb = custom ?? manifest?.regions?.[region]?.bbox ?? [25.5, 35.5, 45, 42.3];
    return bboxToXY(bb);
  }, [region, custom, manifest]);
}

/** Depth reference frame: walls on the north and west sides with 10 km depth lines, labelled in true km. */
export function DepthGrid({ maxDepth = 40 }: { maxDepth?: number }) {
  const ext = useExtent();
  const step = maxDepth > 60 ? 20 : 10;
  const geom = useMemo(() => {
    const { xmin, xmax, ymin, ymax } = ext;
    const v: number[] = [];
    for (let d = 0; d <= maxDepth; d += step) {
      v.push(xmin, ymax, -d, xmax, ymax, -d, xmin, ymin, -d, xmin, ymax, -d);
    }
    const sx = niceStep((xmax - xmin) / 8);
    for (let x = Math.ceil(xmin / sx) * sx; x <= xmax; x += sx) v.push(x, ymax, 0, x, ymax, -maxDepth);
    for (let y = Math.ceil(ymin / sx) * sx; y <= ymax; y += sx) v.push(xmin, y, 0, xmin, y, -maxDepth);
    for (let x = Math.ceil(xmin / sx) * sx; x <= xmax; x += sx) v.push(x, ymin, -maxDepth, x, ymax, -maxDepth);
    for (let y = Math.ceil(ymin / sx) * sx; y <= ymax; y += sx) v.push(xmin, y, -maxDepth, xmax, y, -maxDepth);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    return g;
  }, [ext, maxDepth, step]);
  return (
    <group name="depth-grid">
      <lineSegments geometry={geom} renderOrder={1}>
        <lineBasicMaterial color="#2a3b58" transparent opacity={0.55} depthWrite={false} />
      </lineSegments>
    </group>
  );
}

function niceStep(x: number) {
  const p = 10 ** Math.floor(Math.log10(x)), m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/** True-scale reference bars at the south-west corner: horizontal (km) and vertical (km, shown exaggerated). */
export function ScaleBars() {
  const ext = useExtent();
  const w = ext.xmax - ext.xmin;
  const L = niceStep(w / 6), V = 20;
  const x0 = ext.xmin + w * 0.03, y0 = ext.ymin - w * 0.04;
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([
      x0, y0, 0, x0 + L, y0, 0, x0, y0, 0, x0, y0, -V,
      x0 + L, y0, 0.5, x0 + L, y0, -1, x0 + L / 2, y0, 0.3, x0 + L / 2, y0, -0.6,
      x0, y0, -10, x0 + L * 0.03, y0, -10, x0, y0, -V, x0 + L * 0.05, y0, -V,
    ], 3));
    return g;
  }, [x0, y0, L]);
  return (
    <group name="scale-bars">
      <lineSegments geometry={geom}><lineBasicMaterial color="#e8eef8" /></lineSegments>
    </group>
  );
}
