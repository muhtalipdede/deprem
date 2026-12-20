"use client";
import { useStory } from "@/lib/story";
import { useMemo } from "react";
import * as THREE from "three";
import { useAtlas } from "@/lib/store";

export function terrainHeightKm(t: NonNullable<ReturnType<typeof useAtlas.getState>["assets"]["terrain"]>, x: number, y: number) {
  const fx = (x - t.x0) / t.dx, fy = (y - t.y0) / t.dx;
  const ix = Math.max(0, Math.min(t.nx - 1, Math.round(fx))), iy = Math.max(0, Math.min(t.ny - 1, Math.round(fy)));
  return t.heights[iy * t.nx + ix] / 1000;
}

export default function Terrain() {
  const terrain = useAtlas((s) => s.assets.terrain);
  const baseOpacity = useAtlas((s) => s.terrainOpacity);
  const story = useStory((s) => !!s.active);
  const opacity = story ? Math.min(baseOpacity, 0.3) : baseOpacity;
  const geom = useMemo(() => {
    if (!terrain) return null;
    const { nx, ny, x0, y0, dx, heights } = terrain;
    const step = nx * ny > 400_000 ? 2 : 1;
    const gx = Math.floor((nx - 1) / step) + 1, gy = Math.floor((ny - 1) / step) + 1;
    const pos = new Float32Array(gx * gy * 3), col = new Float32Array(gx * gy * 3);
    const land = new THREE.Color("#6f819c"), high = new THREE.Color("#c3cdd9"), sea = new THREE.Color("#1a2b47"), deep = new THREE.Color("#0b1426");
    const c = new THREE.Color();
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      const h = heights[j * step * nx + i * step], k = (j * gx + i) * 3;
      pos[k] = x0 + i * step * dx; pos[k + 1] = y0 + j * step * dx; pos[k + 2] = h / 1000;
      if (h >= 0) c.copy(land).lerp(high, Math.min(h / 3500, 1));
      else c.copy(sea).lerp(deep, Math.min(-h / 4000, 1));
      col.set([c.r, c.g, c.b], k);
    }
    const idx = new Uint32Array((gx - 1) * (gy - 1) * 6);
    let o = 0;
    for (let j = 0; j < gy - 1; j++) for (let i = 0; i < gx - 1; i++) {
      const a = j * gx + i, b = a + 1, cc = a + gx, d = cc + 1;
      idx.set([a, b, d, a, d, cc], o); o += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    return g;
  }, [terrain]);
  if (!geom) return null;
  return (
    <mesh geometry={geom} renderOrder={50} name="terrain">
      <meshStandardMaterial vertexColors transparent opacity={opacity} depthWrite={false} roughness={0.95} metalness={0}
        side={THREE.DoubleSide} />
    </mesh>
  );
}
