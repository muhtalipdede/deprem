"use client";
// Top bar: brand, one row of experience modes, timeline and language. Camera views live in the scene
// (ViewControls) so the bar stays quiet.
import { useForecast } from "@/lib/forecast";
import { useFly } from "@/lib/fly";
import { useT } from "@/lib/i18n";
import { usePatterns } from "@/lib/patterns";
import { useAtlas, type ViewName } from "@/lib/store";
import { closeStory, useStory } from "@/lib/story";
import { startFly, stopFly } from "./FlyBar";
import { useLive } from "@/lib/live";

type Mode = "atlas" | "live" | "stories" | "patterns" | "forecast" | "fly";

function useMode(): Mode {
  const story = useStory((s) => s.active || s.galleryOpen);
  const fly = useFly((s) => s.active);
  const pat = usePatterns((s) => s.open || s.showNaf);
  const fc = useForecast((s) => s.open || s.show);
  const live = useLive((s) => s.open);
  return fly ? "fly" : story ? "stories" : fc ? "forecast" : pat ? "patterns" : live ? "live" : "atlas";
}

/** Leave whatever mode is active and go back to the plain atlas. */
export function toAtlas() {
  if (useStory.getState().active) closeStory();
  useStory.getState().set({ galleryOpen: false });
  if (useFly.getState().active) stopFly();
  usePatterns.getState().set({ open: false, showNaf: false });
  useForecast.getState().set({ open: false, show: false });
  useLive.getState().set({ open: false });
}

export default function TopBar() {
  const t = useT();
  const s = useAtlas();
  const mode = useMode();
  const tr = s.lang === "tr";
  const tab = (active: boolean) =>
    `whitespace-nowrap rounded-md px-1.5 py-1 text-[12px] transition sm:px-2.5 ${active ? "bg-amber/15 text-amber shadow-[inset_0_0_0_1px_rgba(255,181,71,.45)]" : "text-ink/75 hover:bg-panel-2 hover:text-ink"}`;
  return (
    <header className="pointer-events-auto flex items-center gap-1.5 border-b border-line/70 bg-panel/90 px-2 py-1.5 backdrop-blur sm:gap-3 sm:px-3 md:px-4">
      <button type="button" onClick={() => s.set({ panelOpen: !s.panelOpen })} title={t("menu")}
        className={`rounded-md border px-2 py-1 text-[12px] ${s.panelOpen ? "border-amber/40 text-amber" : "border-line text-ink/80"} ${mode !== "atlas" ? "md:invisible" : ""}`} data-testid="menu-toggle">☰</button>
      <div className="hidden min-w-0 shrink md:block">
        <h1 className="truncate text-[13.5px] font-semibold tracking-wide text-ink" data-testid="app-title">{t("title")}</h1>
      </div>
      <nav className="scroll-thin -mx-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1 md:justify-center" aria-label={tr ? "Modlar" : "Modes"} data-testid="mode-tabs">
        <button type="button" className={tab(mode === "atlas")} onClick={toAtlas} data-testid="mode-atlas">{tr ? "Atlas" : "Atlas"}</button>
        <button type="button" className={`${tab(mode === "live")} flex items-center gap-1`} onClick={() => { toAtlas(); useAtlas.getState().setLayer("live", true); useLive.getState().set({ open: true }); }} data-testid="live-open"
          title={tr ? "Son depremler ve 7 günlük artçı olasılıkları" : "Latest earthquakes and 7-day aftershock probabilities"}>
          <span className="h-1.5 w-1.5 rounded-full bg-[#ff4d5e] shadow-[0_0_6px_#ff4d5e]" />{tr ? "Canlı" : "Live"}</button>
        <button type="button" className={tab(mode === "stories")} onClick={() => { toAtlas(); useStory.getState().set({ galleryOpen: true }); }} data-testid="stories-open">
          <span className="hidden sm:inline">✦ {tr ? "Hikâyeler" : "Stories"}</span><span className="sm:hidden">{tr ? "Hikâye" : "Story"}</span></button>
        <button type="button" className={tab(mode === "patterns")} onClick={() => { toAtlas(); usePatterns.getState().set({ open: true }); }} data-testid="patterns-open">
          <span className="hidden sm:inline">◎ {tr ? "Desenler" : "Patterns"}</span><span className="sm:hidden">{tr ? "Desen" : "Pattern"}</span></button>
        <button type="button" className={tab(mode === "forecast")} onClick={() => { toAtlas(); useForecast.getState().set({ open: true }); }} data-testid="forecast-open"
          title={tr ? "2027 için 1 yıllık deprem olasılıkları" : "One-year earthquake probabilities for 2027"}>
          <span className="hidden sm:inline">◔ {tr ? "2027 Olasılık" : "2027 Odds"}</span><span className="sm:hidden">2027</span></button>
        <label className={`${tab(mode === "fly")} relative flex items-center gap-1`}>
          <span><span className="hidden sm:inline">⟿ {tr ? "Fay uçuşu" : "Fault flight"}</span><span className="sm:hidden">{tr ? "Uçuş" : "Fly"}</span></span>
          <select aria-label="fly" data-testid="fly-select" value="" onChange={(e) => { if (e.target.value) { toAtlas(); startFly(e.target.value); } }}
            className="absolute inset-0 cursor-pointer opacity-0">
            <option value="">—</option>
            <option value="naf">{tr ? "Kuzey Anadolu Fayı" : "North Anatolian Fault"}</option>
            <option value="eaf">{tr ? "Doğu Anadolu Fayı" : "East Anatolian Fault"}</option>
          </select>
        </label>
      </nav>
      <div className="flex shrink-0 items-center gap-1.5">
        {mode === "atlas" && (
          <button type="button" onClick={() => s.setTimeline({ enabled: !s.timeline.enabled, playing: false })} data-testid="timeline-toggle" title={t("timeline")}
            className={`rounded-md border px-2 py-1 text-[12px] ${s.timeline.enabled ? "border-amber/60 text-amber" : "border-line text-ink/75 hover:text-ink"}`}>⏱<span className="ml-1 hidden xl:inline">{t("timeline")}</span></button>
        )}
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

/** Camera presets as a small floating control in the scene. */
export function ViewControls() {
  const t = useT();
  const s = useAtlas();
  const views: [ViewName, string, string][] = [["default", "⟲", t("reset")], ["top", "⬒", t("top")], ["side", "◧", t("side")], ["iso", "◩", t("iso")], ["under", "⬓", t("under")]];
  return (
    <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-line/70 bg-panel/85 p-0.5 backdrop-blur" aria-label={t("camera")} data-testid="view-controls">
      {views.map(([v, icon, label]) => (
        <button key={v} type="button" onClick={() => s.requestView(v)} data-testid={`view-${v}`} title={label}
          className="rounded px-1.5 py-0.5 text-[11px] text-ink/75 hover:bg-panel-2 hover:text-amber">
          <span className="mr-0.5">{icon}</span><span className="hidden sm:inline">{label}</span></button>
      ))}
      <span className="mx-0.5 h-4 w-px bg-line" />
      <button type="button" onClick={() => s.set({ cameraMode: s.cameraMode === "perspective" ? "orthographic" : "perspective" })} data-testid="camera-mode"
        className="rounded px-1.5 py-0.5 text-[11px] text-ink/75 hover:bg-panel-2 hover:text-amber" title={t("perspective")}>
        {s.cameraMode === "perspective" ? t("perspective") : t("orthographic")}</button>
    </div>
  );
}
