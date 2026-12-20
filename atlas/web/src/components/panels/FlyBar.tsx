"use client";
import { useMemo } from "react";
import { fmtNum } from "@/lib/i18n";
import { ROUTES, routeCurve, useFly } from "@/lib/fly";
import { useAtlas } from "@/lib/store";
import { closeStory } from "@/lib/story";
import { Segmented } from "./ui";

const L = (lang: "tr" | "en", tr: string, en: string) => (lang === "tr" ? tr : en);

let prevExag = 5;
export function startFly(id: string) {
  const r = ROUTES.find((x) => x.id === id)!;
  closeStory();
  const a = useAtlas.getState();
  if (!useFly.getState().active) prevExag = a.exaggeration;
  a.set({ layers: { ...a.layers, points: true, faultSurfaces: true } as any, exaggeration: 2 });
  useFly.getState().set({ active: r, s: 0, playing: true });
}

export function stopFly() {
  useFly.getState().set({ active: null, playing: false });
  useAtlas.getState().set({ exaggeration: prevExag });
  useAtlas.getState().requestView("default");
}

export default function FlyBar() {
  const lang = useAtlas((s) => s.lang);
  const st = useFly();
  const c = useMemo(() => (st.active ? routeCurve(st.active) : null), [st.active]);
  if (!st.active || !c) return null;
  const f = st.s / c.length;
  const wp = st.active.waypoints;
  const near = wp[Math.min(wp.length - 1, Math.round(f * (wp.length - 1)))][2];
  return (
    <div className="pointer-events-auto rounded-xl border border-[#4fd8ff]/40 bg-panel/92 p-2.5 backdrop-blur md:p-3" data-testid="fly-bar">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => st.set(st.s >= c.length ? { s: 0, playing: true } : { playing: !st.playing })}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[#4fd8ff] text-[15px] text-abyss">{st.playing ? "❚❚" : "▶"}</button>
        <div>
          <div className="text-[13.5px] font-semibold text-ink">{st.active.name[lang]} · {L(lang, "fay içi uçuş", "fly-through")}</div>
          <div className="num text-[11px] text-muted">{near} · {fmtNum(st.s, lang, 0)} / {fmtNum(c.length, lang, 0)} km · {L(lang, "derinlik", "depth")} {st.depth} km</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Segmented value={st.speed} onChange={(v) => st.set({ speed: v })}
            options={[{ value: 15, label: "15 km/s" }, { value: 30, label: "30" }, { value: 60, label: "60" }]} />
          <Segmented value={st.depth} onChange={(v) => st.set({ depth: v })}
            options={[{ value: 3, label: "3 km" }, { value: 8, label: "8" }, { value: 15, label: "15" }]} />
          <button type="button" onClick={stopFly}
            className="rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:text-ink" data-testid="fly-close">✕ {L(lang, "Çık", "Exit")}</button>
        </div>
      </div>
      <input type="range" min={0} max={c.length} step={1} value={st.s} onChange={(e) => st.set({ s: +e.target.value })}
        className="mt-2 w-full accent-[#4fd8ff]" aria-label="km" />
      <p className="mt-1 text-[10.5px] text-muted">{L(lang,
        "Yoğunluk hacimleri uçuş sırasında gizlenir. Kamera yer altında, fay zonu boyunca yaklaşık bir güzergâhta ilerler. Fay yüzeyleri GEM izleri ve raporlanan eğim/derinlikten modellenmiştir; çizgilerin akışı GEM kayma yönünü ve hızını (ölçekli) gösterir. Noktalar kayıtlı depremlerdir.",
        "Density volumes are hidden during the flight. The camera moves underground along an approximate route through the fault zone. Fault surfaces are modelled from GEM traces with reported dip and depth; stripe flow shows the GEM slip sense and rate (scaled). Dots are catalogued earthquakes.")}</p>
    </div>
  );
}
