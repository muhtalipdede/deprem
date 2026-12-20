"use client";
import { useEffect, useRef } from "react";
import { recomputePreview } from "@/lib/controller";
import { useT } from "@/lib/i18n";
import { dateToDays, daysToDate, useAtlas } from "@/lib/store";
import { Button, Segmented } from "./ui";

const STEP_DAYS = { day: 1, week: 7, month: 30.44, year: 365.25, custom: 0 } as const;

export default function Timeline() {
  const t = useT();
  const tl = useAtlas((s) => s.timeline);
  const filters = useAtlas((s) => s.filters);
  const setTl = useAtlas((s) => s.setTimeline);
  const t0 = dateToDays(filters.start), t1 = dateToDays(filters.end) + 1;
  const raf = useRef<number>(0);

  // playback: advance the time cursor; the point shader filters on the GPU, so this is cheap
  useEffect(() => {
    if (!tl.playing) return;
    let last = performance.now();
    const tick = (now: number) => {
      const s = useAtlas.getState().timeline;
      const step = s.step === "custom" ? Math.max(1, s.windowDays / 12) : STEP_DAYS[s.step];
      if (now - last > (s.animateDensity ? 450 : 90)) {
        last = now;
        const next = s.t + step;
        if (next > t1) { setTl({ playing: false, t: t1 }); return; }
        setTl({ t: next });
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [tl.playing, t1, setTl]);

  // optional density animation: recompute a coarse KDE for the current window in the worker
  useEffect(() => {
    if (!tl.enabled || !tl.animateDensity) return;
    const lo = tl.mode === "cumulative" ? t0 : Math.max(t0, tl.t - tl.windowDays);
    const id = setTimeout(() => recomputePreview({ tMin: lo, tMax: tl.t, res: 8 }), 30);
    return () => clearTimeout(id);
  }, [tl.enabled, tl.animateDensity, tl.t, tl.mode, tl.windowDays, t0]);

  if (!tl.enabled) return null;
  const windowDays = tl.windowDays;
  return (
    <div className="pointer-events-auto rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-2xl backdrop-blur" data-testid="timeline">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <Button variant="primary" onClick={() => { if (tl.t >= t1 - 1) setTl({ t: t0 }); setTl({ playing: !tl.playing }); }} testId="timeline-play">
          {tl.playing ? "❚❚ " + t("pause") : "▶ " + t("play")}</Button>
        <span className="num w-[92px] text-amber">{daysToDate(Math.min(tl.t, t1 - 1))}</span>
        <div className="w-44"><Segmented value={tl.mode} onChange={(v) => setTl({ mode: v })} options={[{ value: "cumulative", label: t("cumulative") }, { value: "sliding", label: t("sliding") }]} /></div>
        <div className="w-72"><Segmented value={tl.step} onChange={(v) => setTl({ step: v })} options={(["day", "week", "month", "year", "custom"] as const).map((k) => ({ value: k, label: t(k === "day" ? "daily" : k === "week" ? "weekly" : k === "month" ? "monthly" : k === "year" ? "yearly" : "custom") }))} /></div>
        {(tl.mode === "sliding" || tl.step === "custom") && (
          <label className="flex items-center gap-1 text-muted">{t("windowDays")}
            <input type="number" min={1} max={3650} value={windowDays} onChange={(e) => setTl({ windowDays: Math.max(1, Number(e.target.value)) })}
              className="num w-16 rounded border border-line bg-abyss px-1 py-0.5 text-ink" /></label>
        )}
        <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={tl.animateDensity} onChange={(e) => setTl({ animateDensity: e.target.checked })} className="accent-[#f6a93b]" />{t("animateDensity")}</label>
        <button type="button" className="ml-auto text-muted hover:text-ink" onClick={() => setTl({ enabled: false, playing: false })}>✕</button>
      </div>
      <input type="range" min={t0} max={t1} step={1} value={Math.min(tl.t, t1)} onChange={(e) => setTl({ t: Number(e.target.value), playing: false })} className="mt-1" aria-label="time" />
      <p className="text-[10.5px] text-muted">{t("noPrediction")}</p>
    </div>
  );
}
