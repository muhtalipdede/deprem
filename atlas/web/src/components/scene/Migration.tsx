"use client";
// NAF 1939-1999 westward sequence from the patterns analysis: USGS epicentres in time order.
import { useMemo } from "react";
import * as THREE from "three";
import { usePatterns } from "@/lib/patterns";
import type { LabelItem } from "./Labels";

export default function NafMigration() {
  const data = usePatterns((s) => s.data);
  const ev = data?.patterns.find((p) => p.id === "naf_migration")?.events ?? [];
  const line = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(ev.flatMap((e: any) => [e.x, e.y, 3]), 3));
    const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: "#ffb547", dashSize: 8, gapSize: 6, transparent: true, opacity: 0.8, depthTest: false }));
    l.computeLineDistances();
    l.renderOrder = 69;
    return l;
  }, [ev]);
  if (!ev.length) return null;
  return (
    <group name="naf-migration">
      <primitive object={line} />
      {ev.map((e: any) => (
        <mesh key={`${e.year}-${e.x}`} position={[e.x, e.y, 3]} renderOrder={70}>
          <sphereGeometry args={[3 + (e.mw - 6.8) * 6, 20, 12]} />
          <meshBasicMaterial color="#ffb547" transparent opacity={0.85} depthTest={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

export function migrationLabelItems(data: any, show: boolean): LabelItem[] {
  if (!show || !data) return [];
  const ev = data.patterns.find((p: any) => p.id === "naf_migration")?.events ?? [];
  // larger events claim label space first; the rest fall back to their sequence number
  const items = ev.map((e: any, i: number) => ({ id: `mig-${i}`, x: e.x, y: e.y, z: 6, cls: "story", dy: i % 2 ? 18 : -18,
    text: `${i + 1} · ${e.year} M${e.mw.toFixed(1)}`, short: `${i + 1}`, declutter: true, mw: e.mw }));
  return items.sort((a: any, b: any) => b.mw - a.mw);
}
