"use client";
// Live earthquakes (last 30 days, USGS + EMSC). Recent events pulse: the last 24 hours always, and
// M>=4 of the last week. In live mode the aftershock zones of recent M>=5 events are drawn too.
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { ageClass, liveSequences, useLive, type LiveEvent } from "@/lib/live";
import type { LabelItem } from "./Labels";
import { useAtlas } from "@/lib/store";

export const LIVE_COLORS = ["#ff4d5e", "#ff9a3c", "#e6cf8a"]; // <24 h, <7 days, <30 days
const Z = 3;
export const liveRadius = (m: number) => 2.6 * Math.pow(1.55, Math.max(0, m - 2.5));

export default function LiveLayer({ zones }: { zones: boolean }) {
  const events = useLive((s) => s.events);
  const af = useLive((s) => s.af);
  const now = useLive((s) => s.fetchedAt) ?? Date.now();
  const exag = useAtlas((s) => s.exaggeration);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const shown = useMemo(() => events.filter((e) => now - e.t < 30 * 86400e3), [events, now]);
  const pulsing = useMemo(() => shown.filter((e) => now - e.t < 86400e3 || (e.mag >= 4 && now - e.t < 7 * 86400e3)), [shown, now]);
  const seqs = useMemo(() => (zones ? liveSequences(events, af?.params ?? null, now) : []), [zones, events, af, now]);

  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const col = new THREE.Color();
    // draw older events first so recent ones sit on top
    const ordered = [...shown].sort((a, b) => a.t - b.t);
    ordered.forEach((e, i) => {
      o.position.set(e.x, e.y, Z);
      const r = liveRadius(e.mag);
      o.scale.set(r, r, r / exag); // the model group stretches z; keep the markers round
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, col.set(LIVE_COLORS[ageClass(now - e.t)]));
    });
    m.count = ordered.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.userData.events = ordered;
  }, [shown, now, exag]);

  if (!shown.length) return null;
  return (
    <group name="live">
      <instancedMesh ref={mesh} args={[undefined, undefined, Math.max(1, shown.length)]} renderOrder={72}
        onClick={(ev) => {
          ev.stopPropagation();
          const e: LiveEvent | undefined = mesh.current?.userData.events?.[ev.instanceId ?? -1];
          if (e) useLive.setState({ sel: e, open: true });
        }}>
        <sphereGeometry args={[1, 16, 10]} />
        <meshBasicMaterial transparent opacity={0.9} depthTest={false} toneMapped={false} />
      </instancedMesh>
      {pulsing.map((e) => <Pulse key={e.id} e={e} color={LIVE_COLORS[ageClass(now - e.t)]} />)}
      {seqs.map((s) => <Zone key={s.main.id} x={s.main.x} y={s.main.y} r={s.radiusKm} />)}
    </group>
  );
}

function Pulse({ e, color }: { e: LiveEvent; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  const r = liveRadius(e.mag);
  const phase = useMemo(() => (e.t % 1700) / 1700, [e.t]);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const k = (clock.elapsedTime / 1.7 + phase) % 1;
    m.scale.setScalar(r * (1.2 + 3.2 * k));
    (m.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - k);
  });
  return (
    <mesh ref={ref} position={[e.x, e.y, Z]} renderOrder={71}>
      <ringGeometry args={[0.86, 1, 48]} />
      <meshBasicMaterial color={color} transparent depthTest={false} toneMapped={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Zone({ x, y, r }: { x: number; y: number; r: number }) {
  const line = useMemo(() => {
    const pts: number[] = [];
    for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; pts.push(x + r * Math.cos(a), y + r * Math.sin(a), Z); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: "#ff9a3c", dashSize: 6, gapSize: 5, transparent: true, opacity: 0.85, depthTest: false }));
    l.computeLineDistances();
    l.renderOrder = 70;
    return l;
  }, [x, y, r]);
  return <primitive object={line} />;
}

export function liveLabelItems(events: LiveEvent[], af: any, now: number, zones: boolean, lang: "tr" | "en"): LabelItem[] {
  if (!zones || !events.length) return [];
  const seqs = liveSequences(events, af?.params ?? null, now);
  return seqs.map((s, i) => {
    const p5 = s.probs.find((q) => q.mt === 5);
    const pct = p5 ? `${(p5.p * 100).toFixed(p5.p < 0.1 ? 1 : 0)}` : "";
    const txt = lang === "tr" ? `M${s.main.mag.toFixed(1)} · 7 gün M≥5: %${pct.replace(".", ",")}` : `M${s.main.mag.toFixed(1)} · 7 d M≥5: ${pct}%`;
    return { id: `live-${i}`, x: s.main.x, y: s.main.y, z: 6, cls: "story", dy: -22, text: txt, short: `M${s.main.mag.toFixed(1)}`, declutter: true } as LabelItem;
  });
}
