"use client";
import { useMemo } from "react";
import * as THREE from "three";
import { PALETTE } from "@/lib/colors";
import { useAtlas } from "@/lib/store";
import { terrainHeightKm } from "./Terrain";

function segments(lines: number[][][], zOf: (x: number, y: number) => number) {
  const out: number[] = [];
  for (const ln of lines) for (let i = 0; i < ln.length - 1; i++) {
    const [x0, y0] = ln[i], [x1, y1] = ln[i + 1];
    out.push(x0, y0, zOf(x0, y0), x1, y1, zOf(x1, y1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  return g;
}

export function Boundaries() {
  const b = useAtlas((s) => s.assets.boundaries);
  const terrain = useAtlas((s) => s.assets.terrain);
  const geoms = useMemo(() => {
    if (!b) return null;
    const z = (x: number, y: number) => (terrain ? Math.max(terrainHeightKm(terrain, x, y), 0) : 0) + 0.15;
    const tr = b.countries.filter((c: any) => c.turkiye).flatMap((c: any) => c.lines);
    const other = b.countries.filter((c: any) => !c.turkiye).flatMap((c: any) => c.lines);
    return { tr: segments(tr, z), other: segments(other, z) };
  }, [b, terrain]);
  if (!geoms) return null;
  return (
    <group name="boundaries">
      <lineSegments geometry={geoms.tr} renderOrder={60}>
        <lineBasicMaterial color="#c4d2e8" transparent opacity={0.9} depthWrite={false} />
      </lineSegments>
      <lineSegments geometry={geoms.other} renderOrder={60}>
        <lineBasicMaterial color={PALETTE.boundary} transparent opacity={0.35} depthWrite={false} />
      </lineSegments>
    </group>
  );
}

export function Faults() {
  const f = useAtlas((s) => s.assets.faults);
  const terrain = useAtlas((s) => s.assets.terrain);
  const geom = useMemo(() => {
    if (!f) return null;
    const z = (x: number, y: number) => (terrain ? terrainHeightKm(terrain, x, y) : 0) + 0.25;
    return segments(f.faults.flatMap((x: any) => x.lines), z);
  }, [f, terrain]);
  if (!geom) return null;
  return (
    <lineSegments geometry={geom} renderOrder={61} name="faults">
      <lineBasicMaterial color={PALETTE.fault} transparent opacity={0.95} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}
