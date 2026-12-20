"use client";
import { usePatterns } from "@/lib/patterns";
import { useForecast } from "@/lib/forecast";
import { useT } from "@/lib/i18n";
import { useAtlas, type ViewName } from "@/lib/store";
import { useStory } from "@/lib/story";
import { startFly } from "./FlyBar";

export default function TopBar() {
  const t = useT();
  const s = useAtlas();
  const views: ViewName[] = ["default", "top", "side", "iso", "under"];
  const vlabel: Record<ViewName, string> = { default: t("reset"), top: t("top"), side: t("side"), iso: t("iso"), under: t("under") };
  return (
    <header className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line/70 bg-panel/90 px-3 py-2 backdrop-blur md:px-4">
      <button type="button" onClick={() => s.set({ panelOpen: !s.panelOpen })} className="rounded-md border border-line px-2 py-1 text-[12px] md:hidden" data-testid="menu-toggle">
        ☰ {t("menu")}</button>
      <div className="min-w-0">
        <h1 className="truncate text-[14px] font-semibold tracking-wide text-ink" data-testid="app-title">{t("title")}</h1>
        <p className="hidden truncate text-[11px] text-muted sm:block">{t("subtitle")}</p>
      </div>
      <nav className="flex items-center gap-1" aria-label={t("camera")}>
        {views.map((v) => (
          <button key={v} type="button" onClick={() => s.requestView(v)} data-testid={`view-${v}`}
            className="rounded px-2 py-1 text-[11.5px] text-ink/80 hover:bg-panel-2 hover:text-amber">{vlabel[v]}</button>
        ))}
        <span className="mx-1 h-4 w-px bg-line" />
        <button type="button" onClick={() => s.set({ cameraMode: s.cameraMode === "perspective" ? "orthographic" : "perspective" })}
          className="rounded px-2 py-1 text-[11.5px] text-ink/80 hover:bg-panel-2 hover:text-amber" data-testid="camera-mode">
          {s.cameraMode === "perspective" ? t("perspective") : t("orthographic")}</button>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={() => useStory.getState().set({ galleryOpen: true })} data-testid="stories-open"
          className="rounded-md bg-gradient-to-r from-amber to-[#ff7a1a] px-2.5 py-1 text-[11.5px] font-semibold text-abyss shadow-[0_0_14px_rgba(255,160,60,.35)] hover:brightness-110">
          ✦ {s.lang === "tr" ? "Deprem Hikâyeleri" : "Earthquake Stories"}</button>
        <button type="button" onClick={() => usePatterns.getState().set({ open: true })} data-testid="patterns-open"
          className="rounded-md border border-amber/50 bg-panel px-2.5 py-1 text-[11.5px] text-amber hover:bg-amber/10">
          ◎ {s.lang === "tr" ? "Desenler" : "Patterns"}</button>
        <button type="button" onClick={() => useForecast.getState().set({ open: true })} data-testid="forecast-open" title={s.lang === "tr" ? "2027 için 1 yıllık deprem olasılıkları" : "One-year earthquake probabilities for 2027"}
          className="rounded-md border border-[#ff8a5c]/60 bg-panel px-2.5 py-1 text-[11.5px] text-[#ffb08f] hover:bg-[#ff8a5c]/10">
          ◔ {s.lang === "tr" ? "2027 Olasılık" : "2027 Odds"}</button>
        <select aria-label="fly" data-testid="fly-select" value="" onChange={(e) => e.target.value && startFly(e.target.value)}
          className="rounded-md border border-[#4fd8ff]/50 bg-panel px-1.5 py-1 text-[11.5px] text-[#9fe8ff]">
          <option value="">{s.lang === "tr" ? "⟿ Fay içinde uç" : "⟿ Fly a fault"}</option>
          <option value="naf">{s.lang === "tr" ? "Kuzey Anadolu Fayı" : "North Anatolian Fault"}</option>
          <option value="eaf">{s.lang === "tr" ? "Doğu Anadolu Fayı" : "East Anatolian Fault"}</option>
        </select>
        <button type="button" onClick={() => s.setTimeline({ enabled: !s.timeline.enabled, playing: false })} data-testid="timeline-toggle"
          className={`rounded-md border px-2 py-1 text-[11.5px] ${s.timeline.enabled ? "border-amber/60 text-amber" : "border-line text-ink/80 hover:text-ink"}`}>⏱ {t("timeline")}</button>
        <span className={`hidden rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wider sm:inline ${s.mode === "api" ? "bg-emerald-900/50 text-emerald-300" : "bg-panel-2 text-muted"}`}>
          {s.mode === "api" ? "API" : "static"}</span>
        <div className="flex rounded-md border border-line text-[11px]" role="group" aria-label={t("language")}>
          {(["tr", "en"] as const).map((l) => (
            <button key={l} type="button" onClick={() => { s.set({ lang: l }); document.documentElement.lang = l; }} data-testid={`lang-${l}`}
              className={`px-2 py-1 uppercase ${s.lang === l ? "bg-panel-2 text-amber" : "text-muted"}`}>{l}</button>
          ))}
        </div>
      </div>
    </header>
  );
}
