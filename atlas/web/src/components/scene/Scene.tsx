"use client";
import { Canvas } from "@react-three/fiber";
import { Bloom, EffectComposer, N8AO } from "@react-three/postprocessing";
import { Suspense, useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { useAtlas } from "@/lib/store";
import CameraRig from "./CameraRig";
import { DepthGrid, ScaleBars } from "./Guides";
import { LabelOverlay, LabelProjector, useLabelItems } from "./Labels";
import { Boundaries, Faults } from "./Lines";
import Points from "./Points";
import { Planes, Tubes, Volumes } from "./Structures";
import Terrain from "./Terrain";
import FaultSurfaces from "./FaultSurfaces";
import FlyCamera from "./FlyCamera";
import Plates, { plateLabelItems } from "./Plates";
import Gaps, { gapLabelItems } from "./Gaps";
import NafMigration, { migrationLabelItems } from "./Migration";
import { usePatterns } from "@/lib/patterns";
import ForecastLayer, { forecastLabelItems } from "./Forecast";
import { useForecast } from "@/lib/forecast";
import StoryScene, { storyLabelItems } from "./Story";
import { useStory } from "@/lib/story";
import { useFly } from "@/lib/fly";
import LiveLayer, { liveLabelItems } from "./Live";
import { useLive } from "@/lib/live";
import { PickPlane, SectionOverlay, ToolMarkers } from "./Tools";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export default function Scene() {
  const layers = useAtlas((s) => s.layers);
  const exag = useAtlas((s) => s.exaggeration);
  const recon = useAtlas((s) => s.recon);
  const [hq, setHq] = useState(true);
  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 760;
    setHq(!coarse);
  }, []);
  const gridDepth = Math.min(80, Math.max(30, Math.ceil(((recon?.meta?.grid?.nz ?? 20) * (recon?.meta?.grid?.dz ?? 2)) / 10) * 10));
  const baseLabels = useLabelItems(gridDepth);
  const story = useStory((s) => s.active);
  const fly = useFly((s) => s.active);
  const lang = useAtlas((s) => s.lang);
  const platesData = useAtlas((s) => s.assets.plates);
  const storyIntro = useStory((s) => s.intro);
  const showGaps = layers.gaps && !story && !fly;
  const showNafRaw = usePatterns((s) => s.showNaf);
  const fc = useForecast();
  const showPlates = layers.plates && !fly && !showGaps && !(showNafRaw && !story) && !(fc.show && !story) && (!story || storyIntro);
  const gapsData = useAtlas((s) => s.assets.gaps);
  const showNaf = showNafRaw && !story && !fly;
  const patternsData = usePatterns((s) => s.data);
  const showFc = fc.show && !story && !fly;
  const live = useLive();
  const liveOpen = live.open && !story && !fly;
  const showLive = (layers.live || liveOpen) && !story && !fly;
  const labels = useMemo(() => [...liveLabelItems(live.events, live.af, live.fetchedAt ?? 0, liveOpen, lang), ...forecastLabelItems(fc.data, showFc, fc.model, lang), ...migrationLabelItems(patternsData, showNaf), ...baseLabels, ...storyLabelItems(story, lang), ...(showPlates ? plateLabelItems(platesData, lang) : []),
    ...(showGaps ? gapLabelItems(gapsData) : [])],
    [baseLabels, story, lang, showPlates, platesData, showGaps, gapsData, showNaf, patternsData, fc.data, fc.model, showFc, live.events, live.af, live.fetchedAt, liveOpen]);
  return (
    <>
    <Canvas className="!absolute inset-0" dpr={[1, hq ? 2 : 1.5]} shadows={false}
      gl={{ antialias: true, preserveDrawingBuffer: true, localClippingEnabled: true, powerPreference: "high-performance" } as any}
      onCreated={({ gl, scene, get }) => {
        gl.localClippingEnabled = true; gl.setClearColor("#05080f");
        (window as any).__atlasGL = { gl, scene, get camera() { return get().camera; } };
      }}
      onPointerMissed={() => useAtlas.getState().tool === "none" && useAtlas.getState().set({ selection: null })}>
      <color attach="background" args={["#05080f"]} />
      <fog attach="fog" args={["#05080f", 4000, 12000]} />
      <ambientLight intensity={0.35} />
      <hemisphereLight args={["#c9d6ff", "#1b1020", 0.55]} />
      <directionalLight position={[-800, -1200, 1500]} intensity={1.25} />
      <directionalLight position={[900, 600, -600]} intensity={0.35} color="#ffb070" />
      <CameraRig />
      <FlyCamera />
      <LabelProjector items={labels} />
      <Suspense fallback={null}>
        <group scale={[1, 1, exag]} name="model">
          {layers.terrain && <Terrain />}
          {layers.boundaries && <Boundaries />}
          {layers.faults && !showGaps && <Faults />}
          {showPlates && <Plates />}
          {showGaps && <Gaps />}
          {showNaf && <NafMigration />}
          {showFc && <ForecastLayer />}
          {showLive && <LiveLayer zones={liveOpen} />}
          {layers.faultSurfaces && <FaultSurfaces opacity={story ? 0.4 : fly ? 0.45 : 0.6} />}
          {!story && layers.points && <Points />}
          {!story && !fly && !showGaps && !liveOpen && layers.volumes && <Volumes />}
          {!story && layers.tubes && <Tubes />}
          {!story && layers.planes && <Planes />}
          {story && <StoryScene />}
          {layers.depthGrid && <DepthGrid maxDepth={gridDepth} />}
          <ScaleBars />
          <PickPlane />
          <ToolMarkers />
          <SectionOverlay depth={gridDepth} />
        </group>
      </Suspense>
      {hq && (
        <EffectComposer multisampling={4} enableNormalPass={false}>
          <N8AO aoRadius={30} intensity={1.6} distanceFalloff={0.6} halfRes />
          <Bloom mipmapBlur intensity={0.32} luminanceThreshold={0.78} luminanceSmoothing={0.2} />
        </EffectComposer>
      )}
    </Canvas>
    <LabelOverlay items={labels} />
    </>
  );
}
