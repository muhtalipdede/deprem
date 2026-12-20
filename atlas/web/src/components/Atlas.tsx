"use client";
import { useEffect } from "react";
import { bootstrap } from "@/lib/controller";
import { useT } from "@/lib/i18n";
import { useAtlas } from "@/lib/store";
import ControlPanel from "./panels/ControlPanel";
import { Disclaimer, ScaleHud } from "./panels/Hud";
import InfoPanel from "./panels/InfoPanel";
import SectionChart from "./panels/SectionChart";
import Timeline from "./panels/Timeline";
import TopBar from "./panels/TopBar";
import Scene from "./scene/Scene";
import { StoryBar, StoryGallery, StoryInfo, StoryIntro } from "./panels/Story";
import PatternsPanel, { NafChip } from "./panels/Patterns";
import ForecastPanel, { ForecastChip } from "./panels/Forecast";
import { ViewControls } from "./panels/TopBar";
import { usePatterns } from "@/lib/patterns";
import { useForecast } from "@/lib/forecast";
import { useStory } from "@/lib/story";
import { useFly } from "@/lib/fly";
import FlyBar from "./panels/FlyBar";
import LivePanel from "./panels/Live";
import { loadLive, useLive } from "@/lib/live";

let started = false;

export default function Atlas() {
  const t = useT();
  const panelOpen = useAtlas((s) => s.panelOpen);
  const tool = useAtlas((s) => s.tool);
  const set = useAtlas((s) => s.set);
  const story = useStory((s) => s.active);
  const fly = useFly((s) => s.active);
  const nafShown = usePatterns((s) => s.showNaf);
  const fcShown = useForecast((s) => s.show);
  const liveOpen = useLive((s) => s.open);
  const mapMode = nafShown || fcShown || liveOpen;
  useEffect(() => {
    if (started) return;
    started = true;
    if (window.innerWidth < 768) set({ panelOpen: false });
    (window as any).__atlas = useAtlas; // exposed for end-to-end tests and debugging
    (window as any).__story = useStory;
    (window as any).__fly = useFly;
    (window as any).__live = useLive;
    loadLive().catch(() => {});
    bootstrap().catch((e) => console.error("bootstrap failed", e));
  }, [set]);
  return (
    <div className="relative h-dvh w-full overflow-hidden bg-abyss text-ink">
      <Scene />
      <div className="pointer-events-none absolute inset-0 flex flex-col">
        <TopBar />
        <div className="relative flex min-h-0 flex-1">
          <aside className={`${story || fly || mapMode ? "!hidden " : ""}pointer-events-auto absolute inset-y-0 left-0 z-20 w-[284px] max-w-[88vw] border-r border-line/70 bg-panel/92 backdrop-blur transition-transform md:static md:translate-x-0 ${panelOpen ? "translate-x-0" : "-translate-x-full md:hidden"}`}>
            <ControlPanel />
          </aside>
          <div className="relative min-w-0 flex-1">
            {story && <div className="absolute inset-x-3 top-3 z-10 lg:right-[310px]"><StoryIntro /></div>}
            {!story && !fly && <NafChip />}
            {!story && !fly && <ForecastChip />}
            {!story && !fly && <LivePanel />}
            {tool !== "none" && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-gold/50 bg-panel/90 px-3 py-1 text-[12px] text-gold">
                {tool === "section" ? t("sectionHint") : t("customBoxHint")}</div>
            )}
            <div className="pointer-events-none absolute bottom-3 right-3 top-3 hidden w-[290px] lg:flex lg:flex-col [&>*]:pointer-events-auto [&>*]:min-h-0" data-testid="right-panel">{story ? <StoryInfo /> : fly || mapMode ? null : <InfoPanel />}</div>
            <div className="absolute bottom-3 left-3 right-3 flex flex-col gap-2 lg:right-[310px]">
              {story ? <StoryBar /> : fly ? <FlyBar /> : <><SectionChart /><Timeline /></>}
              <div className="flex items-end justify-between gap-3">
                {!story && !fly ? <Disclaimer /> : <span />}
                <div className="flex flex-col items-end gap-1.5">
                  {!story && !fly && <ViewControls />}
                  <ScaleHud />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <StoryGallery />
      <PatternsPanel />
      <ForecastPanel />
    </div>
  );
}
