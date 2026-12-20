"use client";
// /clip: the daily 10-second video of the last 24 hours, in the atlas' default view.
// Query: ?render=1 (frames only on request, for the recorder), ?end=<ISO> (window end), ?hours=24,
// ?site=<text shown in the footer>, ?fx=0 (no bloom).
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { CLIP, appearAt, clockAt, fmtClock, fmtDay, fmtDayShort, fmtMag, loadClip, useClip } from "@/lib/clip";
import { DEPTH_STOPS, depthColor } from "@/lib/colors";
import { loadAssets, loadManifest } from "@/lib/data";
import { liveRadius } from "./scene/Live";
import { placeText, type LiveEvent } from "@/lib/live";
import { useAtlas } from "@/lib/store";
import { viewPose } from "./scene/CameraRig";
import { useExtent } from "./scene/Guides";
import { LabelOverlay, LabelProjector, useLabelItems } from "./scene/Labels";
import { Boundaries } from "./scene/Lines";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const EXAG = 5;
const Z = 3;
const ease = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);

function params() {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  return {
    render: q.get("render") === "1", end: q.get("end"), hours: Number(q.get("hours") ?? 24) || 24,
    site: q.get("site") ?? (typeof window === "undefined" ? "" : window.location.host), fx: q.get("fx") !== "0",
  };
}

export default function Clip() {
  const [p] = useState(params);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const s = useAtlas.getState();
    s.set({ exaggeration: EXAG, layers: { ...s.layers, labels: true, depthGrid: false } });
    Promise.all([
      loadManifest("static").then((manifest) => useAtlas.getState().set({ manifest })),
      loadAssets("static").then((assets) => useAtlas.getState().set({ assets })),
      loadClip(p.end, p.hours),
    ]).then(() => setReady(true)).catch((e) => { console.error(e); useClip.setState({ status: "error", error: String(e) }); });
  }, [p]);
  const baseLabels = useLabelItems(40);
  const labels = useMemo(() => baseLabels.filter((l) => !l.id.startsWith("sb-")), [baseLabels]);
  return (
    <div className="relative h-dvh w-full overflow-hidden bg-abyss text-ink" style={{ fontFeatureSettings: '"tnum"' }}>
      {ready && (
        <>
          <Canvas className="!absolute inset-0" frameloop={p.render ? "never" : "always"}
            gl={{ antialias: true, preserveDrawingBuffer: true } as any}
            onCreated={({ gl }) => gl.setClearColor("#05080f")}>
            <color attach="background" args={["#05080f"]} />
            <ambientLight intensity={0.35} />
            <hemisphereLight args={["#c9d6ff", "#1b1020", 0.55]} />
            <directionalLight position={[-800, -1200, 1500]} intensity={1.25} />
            <ClipCamera />
            <Driver render={p.render} />
            <LabelProjector items={labels} />
            <group scale={[1, 1, EXAG]}>
              <Boundaries />
              <Quakes />
            </group>
            {p.fx && (
              <EffectComposer multisampling={4} enableNormalPass={false}>
                <Bloom mipmapBlur intensity={0.45} luminanceThreshold={0.7} luminanceSmoothing={0.2} />
              </EffectComposer>
            )}
          </Canvas>
          <LabelOverlay items={labels} />
          <QuakeTags />
        </>
      )}
      <Hud site={p.site} />
    </div>
  );
}

/** The atlas' default view, framed so that the whole region fits a 16:9 frame. */
function ClipCamera() {
  const ext = useExtent();
  const size = useThree((s) => s.size);
  const set = useThree((s) => s.set);
  const cam = useMemo(() => new THREE.PerspectiveCamera(38, 16 / 9, 1, 60000), []);
  useEffect(() => {
    const { pos, target } = viewPose("default", ext, EXAG);
    // a gentler tilt than the atlas default (close to the top view people share), pulled back a
    // little for 16:9 and lifted under the title
    const dir = new THREE.Vector3(-0.02, -0.42, 0.91).normalize().multiplyScalar(pos.distanceTo(target));
    const t2 = target.clone().add(new THREE.Vector3(0, -(ext.ymax - ext.ymin) * 0.06, 0));
    cam.aspect = size.width / size.height;
    cam.up.set(0, 0, 1);
    cam.position.copy(t2).add(dir.multiplyScalar(0.98 * Math.max(1, 1.9 / cam.aspect)));
    cam.lookAt(t2);
    cam.updateProjectionMatrix();
    set({ camera: cam });
  }, [ext, size, cam, set]);
  return null;
}

/** Real-time preview loops; in render mode the recorder drives the clock through window.__clip. */
function Driver({ render }: { render: boolean }) {
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    if (!render) return;
    (window as any).__clip = {
      duration: CLIP.duration, fps: CLIP.fps,
      get summary() { return useClip.getState().summary; },
      get status() { return useClip.getState().status; },
      frame: (sec: number) => { useClip.setState({ tSec: sec }); advance(sec * 1000); },
      ready: true,
    };
  }, [render, advance]);
  useFrame((_, dt) => {
    if (render) return;
    const s = useClip.getState();
    useClip.setState({ tSec: (s.tSec + dt) % (CLIP.duration + 1.5) });
  });
  return null;
}

// ---------- quakes: dots that pop in with an expanding ring, in time order ----------

const DOT = 1.7; // markers a little larger than in the atlas: the video is watched on phones
const dotR = (m: number) => DOT * liveRadius(m);
const ringLife = (m: number) => 0.8 + 0.35 * Math.max(0, m - 2.5);
const ringMax = (m: number) => dotR(m) * (2.6 + 1.3 * Math.max(0, m - 2.5));

function Quakes() {
  const events = useClip((s) => s.events);
  const t0 = useClip((s) => s.t0), t1 = useClip((s) => s.t1);
  const dots = useRef<THREE.InstancedMesh>(null);
  const rings = useRef<THREE.InstancedMesh>(null);
  const n = Math.max(1, events.length);
  const prep = useMemo(() => events.map((e) => ({ e, a: appearAt(e.t, t0, t1), c: depthColor(e.depth, new THREE.Color()), r: dotR(e.mag) })),
    [events, t0, t1]);
  const o = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const sec = useClip.getState().tSec;
    const d = dots.current, g = rings.current;
    if (!d || !g) return;
    prep.forEach(({ e, a, c, r }, i) => {
      const k = (sec - a) / 0.28; // pop-in with a small overshoot
      const s = k <= 0 ? 0 : k >= 1 ? 1 : ease(k) * (1 + 0.35 * Math.sin(Math.PI * k));
      o.position.set(e.x, e.y, Z);
      o.scale.set(r * s, r * s, (r * s) / EXAG);
      o.updateMatrix();
      d.setMatrixAt(i, o.matrix);
      d.setColorAt(i, c);
      const life = ringLife(e.mag);
      // the first ring is the arrival; M>=4.5 keep pulsing gently for the rest of the clip
      let u = (sec - a) / life;
      if (u >= 1 && e.mag >= 4.5) u = ((sec - a - life) % 1.6) / 1.6 * 0.999;
      // additive rings fade by darkening their colour
      const R = u <= 0 || u >= 1 ? 0 : r + (ringMax(e.mag) - r) * ease(u);
      o.scale.set(R, R, 1);
      o.position.set(e.x, e.y, Z + 0.2);
      o.updateMatrix();
      g.setMatrixAt(i, o.matrix);
      g.setColorAt(i, col.copy(c).lerp(new THREE.Color("#ff5a4a"), 0.35).multiplyScalar(u <= 0 || u >= 1 ? 0 : 1.6 * (1 - u)));
    });
    d.count = g.count = prep.length;
    d.instanceMatrix.needsUpdate = g.instanceMatrix.needsUpdate = true;
    if (d.instanceColor) d.instanceColor.needsUpdate = true;
    if (g.instanceColor) g.instanceColor.needsUpdate = true;
  });
  if (!events.length) return null;
  return (
    <group>
      <instancedMesh ref={rings} args={[undefined, undefined, n]} renderOrder={70} frustumCulled={false}>
        <ringGeometry args={[0.8, 1, 64]} />
        <meshBasicMaterial transparent blending={THREE.AdditiveBlending} depthTest={false} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={dots} args={[undefined, undefined, n]} renderOrder={72} frustumCulled={false}>
        <sphereGeometry args={[1, 20, 12]} />
        <meshBasicMaterial transparent opacity={0.95} depthTest={false} toneMapped={false} />
      </instancedMesh>
      <TagProjector />
    </group>
  );
}

// Magnitude tags for the larger events of the day, placed in the DOM by projecting each frame.
const tagNodes = new Map<string, HTMLDivElement>();

function tagged(events: LiveEvent[]) {
  const byMag = [...events].sort((a, b) => b.mag - a.mag);
  return byMag.filter((e, i) => i < 8 && (e.mag >= 3.5 || i < 3));
}

function TagProjector() {
  const events = useClip((s) => s.events);
  const t0 = useClip((s) => s.t0), t1 = useClip((s) => s.t1);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const list = useMemo(() => tagged(events), [events]);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const sec = useClip.getState().tSec;
    const placed: number[][] = [];
    list.forEach((e, i) => {
      const el = tagNodes.get(e.id);
      if (!el) return;
      const k = (sec - appearAt(e.t, t0, t1) - 0.15) / 0.3;
      if (k <= 0) { el.style.opacity = "0"; return; }
      v.set(e.x, e.y, Z * EXAG).project(camera);
      const sx = (v.x * 0.5 + 0.5) * size.width, sy = (-v.y * 0.5 + 0.5) * size.height - 10 - dotR(e.mag) * 0.75;
      const w = (el.offsetWidth || 60) + 6, h = 22;
      const box = [sx - w / 2, sy - h, sx + w / 2, sy];
      // the largest event always shows; smaller tags yield where they would overlap
      if (i > 0 && placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) { el.style.opacity = "0"; return; }
      placed.push(box);
      el.style.opacity = `${ease(k)}`;
      el.style.transform = `translate(-50%, -100%) translate(${sx.toFixed(1)}px, ${(sy + 6 * (1 - ease(k))).toFixed(1)}px)`;
    });
  });
  return null;
}

function QuakeTags() {
  const events = useClip((s) => s.events);
  const list = useMemo(() => tagged(events), [events]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {list.map((e, i) => (
        <div key={e.id} ref={(el) => { if (el) tagNodes.set(e.id, el); else tagNodes.delete(e.id); }}
          className="absolute left-0 top-0 whitespace-nowrap rounded px-1.5 py-[1px] text-[12px] font-semibold"
          style={{ opacity: 0, background: i === 0 ? "rgba(70,12,10,.82)" : "rgba(20,10,6,.72)", color: i === 0 ? "#ffe7d6" : "#ffe9c2",
            border: `1px solid ${i === 0 ? "rgba(255,110,90,.8)" : "rgba(255,166,77,.55)"}`, textShadow: "none" }}>
          M{fmtMag(e.mag)}{i === 0 && e.place ? <span className="ml-1 font-normal text-[#ffd9c9]">{placeText(e.place, "tr")}</span> : null}
        </div>
      ))}
    </div>
  );
}

// ---------- HUD ----------

function Hud({ site }: { site: string }) {
  const status = useClip((s) => s.status);
  const sec = useClip((s) => Math.round(s.tSec * 30) / 30);
  const t0 = useClip((s) => s.t0), t1 = useClip((s) => s.t1);
  const events = useClip((s) => s.events);
  const now = clockAt(sec, t0, t1);
  const seen = useMemo(() => events.filter((e) => appearAt(e.t, t0, t1) <= sec), [events, t0, t1, sec]);
  const big = seen.reduce<LiveEvent | null>((b, e) => (!b || e.mag > b.mag ? e : b), null);
  const prog = Math.min(1, Math.max(0, (sec - CLIP.intro) / (CLIP.replayEnd - CLIP.intro)));
  const outro = ease((sec - CLIP.replayEnd) / 0.5);
  const intro = ease(sec / 0.45);
  return (
    <div className="pointer-events-none absolute inset-0 text-ink">
      {/* keep the text readable over the map lines */}
      <div className="absolute inset-x-0 top-0 h-[170px]" style={{ background: "linear-gradient(180deg, rgba(5,8,15,.92) 0%, rgba(5,8,15,.6) 60%, rgba(5,8,15,0) 100%)" }} />
      <div className="absolute inset-x-0 bottom-0 h-[70px]" style={{ background: "linear-gradient(0deg, rgba(5,8,15,.9) 0%, rgba(5,8,15,0) 100%)" }} />
      {/* title */}
      <div className="absolute left-8 top-6" style={{ opacity: intro }}>
        <div className="text-[13px] font-semibold uppercase tracking-[0.22em] text-amber/90">Türkiye 3B Sismik Atlas</div>
        <div className="mt-1 text-[34px] font-semibold leading-tight text-white">Son 24 saatte depremler</div>
        {t1 > 0 && <div className="mt-1 text-[15px] text-ink/75">{fmtDay(t0)} {fmtClock(t0)} → {fmtDay(t1)} {fmtClock(t1)} · TSİ</div>}
      </div>
      {/* clock */}
      {t1 > 0 && (
        <div className="absolute right-8 top-6 w-[260px] text-right" style={{ opacity: intro }}>
          <div className="text-[13px] uppercase tracking-[0.18em] text-ink/60">{fmtDayShort(now)}</div>
          <div className="text-[46px] font-semibold leading-none text-white" style={{ fontVariantNumeric: "tabular-nums" }}>{fmtClock(now)}</div>
          <div className="mt-2.5 h-[5px] w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full" style={{ width: `${prog * 100}%`, background: "linear-gradient(90deg,#ffd36b,#ff7a1a,#ff4d5e)" }} />
          </div>
        </div>
      )}
      {/* tally */}
      {status === "ok" && (
        <div className="absolute bottom-16 left-8 rounded-xl border border-white/10 bg-[#070b14]/80 px-5 py-3.5 backdrop-blur"
          style={{ opacity: intro, transform: `scale(${1 + 0.06 * outro})`, transformOrigin: "bottom left", boxShadow: outro > 0 ? `0 0 ${24 * outro}px rgba(255,90,74,${0.35 * outro})` : undefined }}>
          <div className="flex items-baseline gap-2">
            <span className="text-[44px] font-semibold leading-none text-white" style={{ fontVariantNumeric: "tabular-nums" }}>{seen.length}</span>
            <span className="text-[17px] text-ink/80">deprem <span className="text-ink/55">(M≥{fmtMag(CLIP.minMag)})</span></span>
          </div>
          <div className="mt-1 text-[14px] text-ink/70" style={{ fontVariantNumeric: "tabular-nums" }}>
            M≥3: {seen.filter((e) => e.mag >= 3).length} · M≥4: {seen.filter((e) => e.mag >= 4).length}
          </div>
          {big && (
            <div className="mt-1.5 text-[16px] text-white">
              En büyük: <span className="font-semibold text-[#ff8a6a]">M{fmtMag(big.mag)}</span>
              <span className="text-ink/80"> · {placeText(big.place, "tr")} · {fmtClock(big.t)}</span>
            </div>
          )}
          {events.length === 0 && <div className="mt-1.5 text-[15px] text-ink/75">Bu sürede M≥{fmtMag(CLIP.minMag)} deprem kaydedilmedi.</div>}
        </div>
      )}
      {status === "error" && <div className="absolute bottom-16 left-8 text-[16px] text-[#ff8a6a]">Deprem verisi alınamadı.</div>}
      {status === "loading" && <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Yükleniyor…</div>}
      {/* legend */}
      <div className="absolute bottom-16 right-8 w-[230px] rounded-xl border border-white/10 bg-[#070b14]/80 px-4 py-3 backdrop-blur" style={{ opacity: intro }}>
        <div className="text-[12px] text-ink/70">Derinlik (km)</div>
        <div className="mt-1.5 h-[7px] rounded-full" style={{ background: `linear-gradient(90deg, ${DEPTH_STOPS.slice(0, 6).map(([d, c]) => `${c} ${(d / 70) * 100}%`).join(", ")})` }} />
        <div className="mt-1 flex justify-between text-[11px] text-ink/60"><span>0</span><span>12</span><span>20</span><span>35</span><span>70+</span></div>
        <div className="mt-2 flex items-center gap-2 text-[12px] text-ink/70">
          {[3, 4, 5].map((m) => (<span key={m} className="flex items-center gap-1">
            <span className="inline-block rounded-full bg-[#ffd36b]" style={{ width: 4 + (m - 2.5) * 4, height: 4 + (m - 2.5) * 4 }} />M{m}</span>))}
          <span className="text-ink/50">büyüklük</span>
        </div>
      </div>
      {/* footer */}
      <div className="absolute bottom-5 left-8 right-8 flex justify-between text-[12px] text-ink/55" style={{ opacity: intro }}>
        <span>Veri: USGS · EMSC (AFAD/KOERI dahil) · otomatik ön çözümler, sonradan değişebilir</span>
        <span className="text-ink/70">{site}</span>
      </div>
    </div>
  );
}
