"use client";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { depthColor } from "@/lib/colors";
import { fmtNum } from "@/lib/i18n";
import { unlockSound } from "@/lib/sound";
import { SETTINGS, azimuthWord } from "@/lib/tectonics";
import { closeStory, startStory, energyJ, fmtLocal, fmtRel, loadStoryIndex, openStory, secToU, upperBound, uToSec, useStory,
  type SequenceMeta } from "@/lib/story";
import { useAtlas } from "@/lib/store";
import { VP, VS } from "../scene/Story";
import { Segmented, Stat } from "./ui";

const L = (lang: "tr" | "en", tr: string, en: string) => (lang === "tr" ? tr : en);

export function StoryGallery() {
  const lang = useAtlas((s) => s.lang);
  const open = useStory((s) => s.galleryOpen);
  const index = useStory((s) => s.index);
  const set = useStory((s) => s.set);
  useEffect(() => { if (open) loadStoryIndex().catch((e) => console.error("stories", e)); }, [open]);
  if (!open) return null;
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-start justify-center overflow-y-auto bg-abyss/70 p-3 pt-16 backdrop-blur-sm md:p-8 md:pt-20"
      onClick={() => set({ galleryOpen: false })} data-testid="story-gallery">
      <div className="w-full max-w-[980px]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold text-ink">{L(lang, "Deprem Hikâyeleri", "Earthquake Stories")}</h2>
            <p className="max-w-[640px] text-[12.5px] text-muted">{L(lang,
              "Büyük bir depremden önceki bir yıl ve sonraki bir yıl, kataloğa kaydedilmiş gerçek olaylarla, logaritmik zamanda yeniden oynatılır. Ana şoka yaklaştıkça zaman yavaşlar. Boyut büyüklüğü, renk derinliği gösterir. Bu bir tekrar oynatmadır, tahmin değildir.",
              "One year before and one year after a large earthquake, replayed in logarithmic time with real catalogued events. Time slows down near the mainshock. Size shows magnitude, colour shows depth. This is a replay, not a forecast.")}</p>
          </div>
          <button type="button" className="rounded-md border border-line px-2 py-1 text-[12px] text-muted hover:text-ink" onClick={() => set({ galleryOpen: false })}>✕</button>
        </div>
        {!index && <p className="text-[12px] text-muted">…</p>}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {index?.map((s) => <StoryCard key={s.id} s={s} lang={lang} />)}
        </div>
      </div>
    </div>
  );
}

function StoryCard({ s, lang }: { s: SequenceMeta; lang: "tr" | "en" }) {
  const m = s.mainshock;
  const col = depthColor(m.depth_km).getStyle();
  return (
    <button type="button" data-testid={`story-${s.id}`} onClick={() => openStory(s).catch((e) => console.error(e))}
      className="group relative overflow-hidden rounded-xl border border-line bg-panel/95 p-3 text-left transition hover:border-amber/60 hover:bg-panel-2">
      <div className="pointer-events-none absolute -right-6 -top-6 h-28 w-28 rounded-full opacity-25 blur-2xl transition group-hover:opacity-45" style={{ background: col }} />
      <div className="flex items-baseline justify-between">
        <span className="num text-[26px] font-semibold leading-none text-ink">M{m.magnitude.toFixed(1)}</span>
        <span className="num text-[11px] text-muted">{m.depth_km.toFixed(0)} km{m.depth_fixed ? "*" : ""}</span>
      </div>
      <div className="mt-2 text-[13px] font-medium text-ink">{s.name[lang]}</div>
      <div className="text-[11px] text-muted">{fmtLocal(m.time, lang)}</div>
      <div className="mt-2 flex gap-3 text-[11px] text-muted">
        <span><span className="num text-[#7fd0ff]">{fmtNum(s.n_before, lang)}</span> {L(lang, "önce", "before")}</span>
        <span><span className="num text-amber">{fmtNum(s.n_after, lang)}</span> {L(lang, "sonra", "after")}</span>
        <span className="ml-auto">{s.sources.join(", ")}</span>
      </div>
    </button>
  );
}

const TICKS: [number, string, string][] = [
  [-365 * 86400, "−1y", "−1y"], [-30 * 86400, "−1ay", "−1mo"], [-7 * 86400, "−1hf", "−1wk"], [-86400, "−1g", "−1d"], [-3600, "−1sa", "−1h"],
  [0, "0", "0"], [60, "1dk", "1m"], [3600, "1sa", "1h"], [86400, "1g", "1d"], [7 * 86400, "1hf", "1wk"], [30 * 86400, "1ay", "1mo"], [365 * 86400, "1y", "1y"],
];

/** Magnitude–time strip in log-time: every catalogued event up to "now" as a stem. Click or drag to scrub. */
function Strip() {
  const ref = useRef<HTMLCanvasElement>(null);
  const lang = useAtlas((s) => s.lang);
  const data = useStory((s) => s.data);
  const u = useStory((s) => s.u);
  const uMin = useStory((s) => s.uMin), uMax = useStory((s) => s.uMax);
  const drag = useRef(false);
  useEffect(() => {
    const c = ref.current; if (!c || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const g = c.getContext("2d")!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const X = (v: number) => ((v - uMin) / (uMax - uMin)) * W;
    const Y = (m: number) => H - 14 - (Math.max(m, 0) / 8) * (H - 20);
    g.strokeStyle = "rgba(128,145,171,.25)"; g.lineWidth = 1;
    for (const m of [2, 4, 6]) { g.beginPath(); g.moveTo(0, Y(m)); g.lineTo(W, Y(m)); g.stroke(); }
    g.fillStyle = "#7f93b3"; g.font = "10px ui-monospace, monospace";
    for (const m of [2, 4, 6]) g.fillText(`M${m}`, 2, Y(m) - 2);
    for (const [s, tr, en] of TICKS) {
      const x = X(secToU(s)); if (x < 0 || x > W) continue;
      g.fillStyle = s === 0 ? "#ffd27a" : "#7f93b3"; g.fillText(lang === "tr" ? tr : en, Math.min(W - 24, x + 2), H - 2);
      g.strokeStyle = s === 0 ? "rgba(255,210,122,.5)" : "rgba(128,145,171,.18)"; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H - 12); g.stroke();
    }
    const n = upperBound(data.u, u);
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const m = data.mag[i]; if (m < 1.5 && n > 20000) continue;
      const x = X(data.u[i]);
      depthColor(-data.z[i], col);
      g.strokeStyle = `rgba(${(col.r * 255) | 0},${(col.g * 255) | 0},${(col.b * 255) | 0},${m >= 4 ? 0.95 : 0.45})`;
      g.lineWidth = m >= 5 ? 2 : 1;
      g.beginPath(); g.moveTo(x, Y(0)); g.lineTo(x, Y(m)); g.stroke();
    }
    const xc = X(u);
    g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xc, 0); g.lineTo(xc, H - 12); g.stroke();
  }, [data, u, uMin, uMax, lang]);
  const scrub = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    useStory.getState().set({ u: uMin + f * (uMax - uMin) });
  };
  return (
    <canvas ref={ref} className="h-[86px] w-full cursor-ew-resize touch-none rounded-md bg-abyss/60" data-testid="story-strip"
      onPointerDown={(e) => { drag.current = true; (e.target as Element).setPointerCapture(e.pointerId); scrub(e); }}
      onPointerMove={(e) => drag.current && scrub(e)} onPointerUp={() => (drag.current = false)} />
  );
}

export function StoryBar() {
  const lang = useAtlas((s) => s.lang);
  const st = useStory();
  const meta = st.active, data = st.data;
  const stats = useMemo(() => {
    if (!data || !meta) return null;
    const n = upperBound(data.u, st.u);
    const t = uToSec(st.u);
    let before = 0, after = 0, maxAfter = 0, eAfter = 0, lastHour = 0;
    const iMain = upperBound(data.u, 0);
    for (let i = 0; i < n; i++) {
      if (data.dt[i] < 0) before++;
      else if (i !== iMain - 1) { after++; maxAfter = Math.max(maxAfter, data.mag[i]); eAfter += energyJ(data.mag[i]); }
      if (t - data.dt[i] <= 3600) lastHour++;
    }
    return { n, t, before, after, maxAfter, eAfter, lastHour };
  }, [data, meta, st.u]);
  if (!meta) return null;
  const m = meta.mainshock;
  const t = stats?.t ?? 0;
  const absIso = new Date(Date.parse(m.time) + t * 1000).toISOString();
  const pFront = t > 0 ? VP * t : 0, sFront = t > 0 ? VS * t : 0;
  return (
    <div className="pointer-events-auto rounded-xl border border-amber/30 bg-panel/92 p-2.5 backdrop-blur md:p-3" data-testid="story-bar">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-testid="story-play" onClick={() => {
          if (st.sound) unlockSound();
          if (st.intro) { startStory(); return; }
          st.set(st.u >= st.uMax ? { u: st.uMin, playing: true } : { playing: !st.playing });
        }} className="flex h-9 w-9 items-center justify-center rounded-full bg-amber text-[15px] text-abyss hover:brightness-110">
          {st.playing ? "❚❚" : "▶"}</button>
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold text-ink">{meta.name[lang]} · M{m.magnitude.toFixed(1)}</div>
          <div className="num text-[11px] text-muted">{data ? fmtLocal(absIso, lang) : L(lang, "yükleniyor…", "loading…")} <span className="opacity-70">(TSİ)</span></div>
        </div>
        <div className="num ml-1 rounded-md bg-abyss/70 px-2 py-1 text-[20px] font-semibold leading-none md:text-[24px]"
          style={{ color: t < 0 ? "#7fd0ff" : "#ffd27a" }} data-testid="story-clock">{fmtRel(t, lang)}</div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Segmented value={st.speed} onChange={(v) => st.set({ speed: v })}
            options={[{ value: 0.5, label: "½×" }, { value: 1, label: "1×" }, { value: 2, label: "2×" }, { value: 4, label: "4×" }]} />
          <Segmented value={st.colorMode} onChange={(v) => st.set({ colorMode: v })}
            options={[{ value: "depth", label: L(lang, "Derinlik", "Depth") }, { value: "phase", label: L(lang, "Önce/Sonra", "Before/After") }]} />
          <button type="button" onClick={() => st.set({ showStress: !st.showStress })} data-testid="story-stress"
            className={`rounded-md border px-2 py-1 text-[11px] ${st.showStress ? "border-[#ff7a5c]/70 text-[#ffb09c]" : "border-line text-muted"}`}>ΔCFS {L(lang, "Gerilme", "Stress")}</button>
          <button type="button" onClick={() => st.set({ cinematic: !st.cinematic })}
            className={`rounded-md border px-2 py-1 text-[11px] ${st.cinematic ? "border-amber/60 text-amber" : "border-line text-muted"}`}>🎥 {L(lang, "Sinematik", "Cinematic")}</button>
          <button type="button" onClick={() => { if (!st.sound) unlockSound(); st.set({ sound: !st.sound }); }} data-testid="story-sound"
            className={`rounded-md border px-2 py-1 text-[11px] ${st.sound ? "border-amber/60 text-amber" : "border-line text-muted"}`}>{st.sound ? "🔊" : "🔈"} {L(lang, "Ses", "Sound")}</button>
          <button type="button" onClick={() => closeStory()} data-testid="story-close"
            className="rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-ink">✕ {L(lang, "Çık", "Exit")}</button>
        </div>
      </div>
      <div className="mt-2"><Strip /></div>
      {stats && (
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11.5px] sm:grid-cols-4">
          <span className="text-muted">{L(lang, "Ana şoktan önce", "Before mainshock")}: <span className="num text-[#7fd0ff]">{fmtNum(stats.before, lang)}</span></span>
          <span className="text-muted">{L(lang, "Ana şoktan sonra", "After mainshock")}: <span className="num text-amber">{fmtNum(stats.after, lang)}</span></span>
          <span className="text-muted">{L(lang, "Son 1 saatte", "Last hour")}: <span className="num text-ink">{fmtNum(stats.lastHour, lang)}</span></span>
          <span className="text-muted">{L(lang, "En büyük artçı", "Largest aftershock")}: <span className="num text-ink">{stats.maxAfter ? `M${stats.maxAfter.toFixed(1)}` : "–"}</span></span>
          {t > 0 && t < 120 && (
            <span className="col-span-2 text-muted sm:col-span-4">
              <span className="text-[#8fd3ff]">P</span> {fmtNum(pFront, lang, 0)} km · <span className="text-[#ff9a3c]">S</span> {fmtNum(sFront, lang, 0)} km
              <span className="ml-2 opacity-70">{L(lang, "(dalga cepheleri, ortalama kabuk hızları Vp 6,0 / Vs 3,5 km/s, basitleştirilmiş)", "(wave fronts, average crustal Vp 6.0 / Vs 3.5 km/s, simplified)")}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Aftershock rate vs time since the mainshock, log–log, built up as the replay advances (measured counts). */
function OmoriChart() {
  const ref = useRef<HTMLCanvasElement>(null);
  const lang = useAtlas((s) => s.lang);
  const data = useStory((s) => s.data), meta = useStory((s) => s.active);
  const u = useStory((s) => s.u);
  const bins = useMemo(() => {
    if (!data || !meta) return null;
    const mc = meta.mc_after ?? 2;
    const edges: number[] = []; for (let e = -3; e <= 2.6; e += 0.2) edges.push(10 ** e); // days
    const counts = new Array(edges.length - 1).fill(0);
    const tAt = new Float64Array(data.n);
    for (let i = 0; i < data.n; i++) tAt[i] = data.dt[i] / 86400;
    return { edges, counts, tAt, mc };
  }, [data, meta]);
  useEffect(() => {
    const c = ref.current; if (!c || !bins || !data) return;
    const tNow = uToSec(u) / 86400;
    bins.counts.fill(0);
    for (let i = 0; i < data.n; i++) {
      const td = bins.tAt[i]; if (td <= 0 || td > tNow || data.mag[i] < bins.mc) continue;
      const k = Math.floor((Math.log10(td) + 3) / 0.2); if (k >= 0 && k < bins.counts.length) bins.counts[k]++;
    }
    const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W * dpr) { c.width = W * dpr; c.height = H * dpr; }
    const g = c.getContext("2d")!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const X = (d: number) => 24 + ((Math.log10(d) + 3) / 5.6) * (W - 28);
    const Y = (r: number) => H - 14 - ((Math.log10(r) + 1) / 6) * (H - 20); // rate 0.1 .. 1e5 per day
    g.strokeStyle = "rgba(128,145,171,.25)"; g.fillStyle = "#7f93b3"; g.font = "9.5px ui-monospace, monospace";
    for (const [d, lab] of [[1 / 1440 * 60, "1sa"], [1, "1g"], [30, "1ay"], [365, "1y"]] as [number, string][]) {
      const x = X(d); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H - 12); g.stroke();
      g.fillText(lang === "tr" ? lab : lab.replace("sa", "h").replace("g", "d").replace("ay", "mo"), x + 2, H - 2);
    }
    for (const r of [1, 100, 10000]) { const y = Y(r); g.beginPath(); g.moveTo(24, y); g.lineTo(W, y); g.stroke(); g.fillText(r >= 10000 ? "10⁴" : String(r), 0, y + 3); }
    g.fillStyle = "#ffb347";
    for (let k = 0; k < bins.counts.length; k++) {
      const n = bins.counts[k]; if (!n) continue;
      const a = bins.edges[k], b = bins.edges[k + 1];
      if (b > tNow * 1.0001 && a > tNow) continue;
      const rate = n / (Math.min(b, tNow) - a);
      if (!(rate > 0)) continue;
      g.beginPath(); g.arc(X(Math.sqrt(a * b)), Y(rate), 2.6, 0, Math.PI * 2); g.fill();
    }
  }, [bins, data, u, lang]);
  return <canvas ref={ref} className="h-[120px] w-full rounded-md bg-abyss/60" />;
}

export function StoryInfo() {
  const lang = useAtlas((s) => s.lang);
  const meta = useStory((s) => s.active);
  if (!meta) return null;
  const m = meta.mainshock, r = meta.rupture_estimate;
  return (
    <div className="flex max-h-full flex-col gap-2 overflow-y-auto rounded-xl border border-line/80 bg-panel/92 p-3 backdrop-blur" data-testid="story-info">
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{L(lang, "Ana şok", "Mainshock")}</div>
      <Stat label={L(lang, "Büyüklük", "Magnitude")} value={`M${m.magnitude.toFixed(1)}`} tone="measured" />
      <Stat label={L(lang, "Derinlik", "Depth")} value={`${m.depth_km.toFixed(1)} km${m.depth_fixed ? L(lang, " (sabit)", " (fixed)") : ""}`} tone={m.depth_fixed ? "visual" : "measured"} />
      <Stat label={L(lang, "Zaman (TSİ)", "Time (TRT)")} value={fmtLocal(m.time, lang)} tone="measured" />
      <Stat label={L(lang, "Yer", "Place")} value={<span className="text-[11px]">{m.place ?? "–"}</span>} />
      <Stat label={L(lang, "Kaynak", "Source")} value={meta.sources.join(", ")} />
      <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{L(lang, "Artçı oranı (Omori)", "Aftershock rate (Omori)")}</div>
      <OmoriChart />
      <p className="text-[10.5px] leading-snug text-muted">{L(lang,
        `M≥${(meta.mc_after ?? 2).toFixed(1)} olayların günlük sayısı, ana şoktan geçen süreye karşı (log–log). Zamanla ~1/t azalan eğri Omori yasasıdır.`,
        `Daily count of M≥${(meta.mc_after ?? 2).toFixed(1)} events against time since the mainshock (log–log). The ~1/t decay is Omori's law.`)}</p>
      <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{L(lang, "Pencere ve kalite", "Window and quality")}</div>
      <Stat label={L(lang, "Yarıçap", "Radius")} value={`${fmtNum(meta.window.radius_km, lang, 0)} km`} />
      <Stat label={L(lang, "Önce / sonra", "Before / after")} value={`${fmtNum(meta.n_before, lang)} / ${fmtNum(meta.n_after, lang)}`} tone="measured" />
      <Stat label={L(lang, "Mc (sonra)", "Mc (after)")} value={meta.mc_after != null ? fmtNum(meta.mc_after, lang, 1) : "–"} tone="inferred" />
      <Stat label={L(lang, "Sabit derinlik payı", "Fixed-depth share")} value={`${Math.round((meta.fixed_depth_fraction ?? 0) * 100)} %`} tone="measured" />
      {meta.stress && <StressInfo meta={meta} lang={lang} />}
      {r && !meta.stress && (
        <>
          <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{L(lang, "Tahmini kırılma boyutu", "Estimated rupture size")}</div>
          <Stat label={L(lang, "Uzunluk × genişlik", "Length × width")} value={`${fmtNum(r.length_km, lang, 0)} × ${fmtNum(r.width_km, lang, 0)} km`} tone="inferred" />
          <Stat label={L(lang, "Doğrultu", "Strike")} value={r.strike_reliable ? `${Math.round(r.strike_deg)}°` : L(lang, "belirsiz", "unclear")} tone="inferred" />
          <p className="text-[10.5px] leading-snug text-muted">{L(lang,
            "Boyut Wells & Coppersmith (1994) bağıntısından, doğrultu ilk haftanın artçılarının ana ekseninden çıkarılmıştır. Sahnedeki turuncu düşey yüzey bu tahmindir, ölçülmüş fay değildir.",
            "Size from Wells & Coppersmith (1994); strike from the principal axis of first-week aftershocks. The orange vertical sheet in the scene is this estimate, not a mapped fault.")}</p>
        </>
      )}
      <p className="mt-1 rounded-md border border-line/70 bg-abyss/50 p-2 text-[10.5px] leading-snug text-muted">{L(lang,
        "Kaydedilmiş olayların tekrar oynatmasıdır. Ana şoktan önceki olayların 'öncü' olduğu ancak sonradan bilinebilir. Dalga küreleri ve halkalar görsel vurgudur (ana şokun P/S cepheleri hariç). Hiçbir şey tahmin edilmez.",
        "A replay of catalogued events. Events before a mainshock can only be called foreshocks in hindsight. Shells and rings are visual emphasis (except the mainshock's P/S fronts). Nothing is forecast.")}</p>
    </div>
  );
}

export function StoryIntro() {
  const lang = useAtlas((s) => s.lang);
  const meta = useStory((s) => s.active);
  const intro = useStory((s) => s.intro);
  const loading = useStory((s) => s.loading);
  if (!meta || !intro) return null;
  const st = SETTINGS[meta.id];
  const pm = st && meta.plate_motion ? meta.plate_motion[st.motion] : null;
  return (
    <div className="pointer-events-auto mx-auto w-full max-w-[620px] rounded-xl border border-[#d38bff]/50 bg-panel/94 p-4 shadow-[0_0_40px_rgba(160,90,255,.18)] backdrop-blur" data-testid="story-intro">
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#d8b4ff]">{st?.boundary[lang] ?? L(lang, "Tektonik ortam", "Tectonic setting")}</div>
      <div className="mt-1 text-[17px] font-semibold text-ink">{meta.name[lang]} · M{meta.mainshock.magnitude.toFixed(1)}</div>
      {st && <p className="mt-2 text-[13px] leading-relaxed text-ink/85">{st.text[lang]}</p>}
      {pm && st && (
        <div className="mt-3 flex items-center gap-3 rounded-lg bg-abyss/60 px-3 py-2">
          <span className="text-[22px] text-[#c3b2ff]" style={{ display: "inline-block", transform: `rotate(${pm.azimuth_deg}deg)` }}>↑</span>
          <div className="text-[12px] text-muted">
            <div><span className="text-ink/90">{st.motionLabel[lang]}:</span> <span className="num text-[15px] text-[#e3dbff]">~{fmtNum(pm.speed_mm_yr, lang, 0)} mm/{L(lang, "yıl", "yr")}</span> · {azimuthWord(pm.azimuth_deg, lang)}{L(lang, " yönünde", "")}</div>
            <div className="text-[10.5px]">{L(lang, "Episantırda hesaplanan rijit levha hızı (GPS Euler vektörleri, Aktuğ vd. 2009). İstasyon ölçümü değildir.",
              "Rigid-plate velocity evaluated at the epicentre (GPS Euler vectors, Aktuğ et al. 2009). Not a station measurement.")}</div>
          </div>
        </div>
      )}
      {st?.caveat && <p className="mt-2 text-[11px] text-muted">{st.caveat[lang]}</p>}
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-[10.5px] text-muted">{st?.pair
          ? L(lang, "Mor çizgiler: levha sınırları (Bird 2003). Yanıp sönen: bu depremle ilgili levha sınırı.",
            "Purple lines: plate boundaries (Bird 2003). Pulsing: the plate boundary relevant to this earthquake.")
          : L(lang, "Mor çizgiler: levha sınırları (Bird 2003).", "Purple lines: plate boundaries (Bird 2003).")}</span>
        <button type="button" onClick={() => startStory()} disabled={loading} data-testid="story-start"
          className="shrink-0 rounded-full bg-amber px-4 py-2 text-[13px] font-semibold text-abyss hover:brightness-110 disabled:opacity-50">
          ▶ {loading ? L(lang, "yükleniyor…", "loading…") : L(lang, "Hikâyeyi başlat", "Start the story")}</button>
      </div>
    </div>
  );
}

function StressInfo({ meta, lang }: { meta: SequenceMeta; lang: "tr" | "en" }) {
  const s = meta.stress!;
  const m = s.model, v = s.validation;
  const pct = (x: number | null | undefined) => (x == null ? "–" : `${Math.round(x * 100)} %`);
  return (
    <div data-testid="stress-info">
      <div className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{L(lang, "Gerilme aktarımı (Coulomb, model)", "Stress transfer (Coulomb, model)")}</div>
      <div className="my-1.5 h-2 rounded" style={{ background: "linear-gradient(90deg,#4d8cff,#9fb8ff 35%,transparent 50%,#ffb38a 65%,#ff3b30)" }} />
      <div className="num flex justify-between text-[10px] text-muted"><span>−1 bar</span><span>{L(lang, "rahatlayan", "relaxed")} · {L(lang, "yüklenen", "loaded")}</span><span>+1 bar</span></div>
      <Stat label={L(lang, "Kaynak modeli", "Source model")} value={<span className="text-[11px]">{m.method === "single_plane_wc94" ? L(lang, "tek düzlem (WC94)", "single plane (WC94)") : L(lang, `${m.n_patches} GEM fay parçası`, `${m.n_patches} GEM fault patches`)}</span>} tone="inferred" />
      <Stat label={L(lang, "Toplam uzunluk / kayma", "Total length / slip")} value={`${fmtNum(m.total_length_km, lang, 0)} km / ${fmtNum(m.slip_m, lang, 1)} m`} tone="inferred" />
      {v && (
        <>
          <Stat label={L(lang, "Artçılar pozitif bölgede", "Aftershocks in positive ΔCFS")} value={pct(v.fraction_positive)} tone="measured" />
          <Stat label={L(lang, "Alanın pozitif payı", "Area that is positive")} value={pct(v.area_fraction_positive)} tone="inferred" />
        </>
      )}
      <p className="text-[10.5px] leading-snug text-muted">{L(lang,
        `Kırmızı bölgeler ve faylar bu depremle yüklendi (sonraki kırılma kolaylaştı), maviler rahatladı. Okada (1992) elastik yarı uzay; ${m.n_patches > 1 ? "artçıların yoğunlaştığı GEM fay izleri" : "Wells & Coppersmith boyutunda tek düzlem"}, düzgün kayma, μ' = 0,4. Harita ${10} km derinlikte, ana şokun mekanizmasıyla. Artçıların pozitif bölgeye düşme oranı alan payından büyükse model artçı dağılımını kısmen açıklıyor demektir. Bu bir olasılık göstergesidir; ne zaman deprem olacağını söylemez.`,
        `Red regions and faults were loaded by this earthquake (brought closer to failure), blue were relaxed. Okada (1992) elastic half-space; ${m.n_patches > 1 ? "GEM traces where aftershocks cluster" : "one Wells & Coppersmith plane"}, uniform slip, μ' = 0.4. The map is at 10 km depth on the mainshock mechanism. If the share of aftershocks in positive ΔCFS exceeds the positive area share, the model partly explains where aftershocks went. This is a likelihood indicator; it does not say when an earthquake will happen.`)}</p>
    </div>
  );
}
