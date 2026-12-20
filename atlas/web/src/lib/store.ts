import { create } from "zustand";
import type { DensityField, MeshData, PointColumns, Terrain } from "./formats";
import type { Lang } from "./i18n";

export type LayerKey = "points" | "volumes" | "tubes" | "planes" | "faults" | "faultSurfaces" | "plates" | "gaps" | "terrain" | "labels" | "depthGrid" | "boundaries" | "live";
export type ViewName = "default" | "top" | "side" | "iso" | "under";
export type Tool = "none" | "section" | "bbox";
export type ColorBy = "depth" | "support" | "stability";

export interface Filters {
  start: string; end: string; minMag: number; maxMag: number; minDepth: number; maxDepth: number;
  sources: string[]; hideFixed: boolean;
}

export interface ReconParams {
  iso: boolean; tubes: boolean; planes: boolean;
  threshold: number; bandwidthH: number; bandwidthV: number;
  kernel: "isotropic" | "anisotropic" | "adaptive"; weighting: "uniform" | "magnitude" | "temporal";
  fixedDepthMode: "inflate" | "exclude" | "include"; resolution: number; smoothing: number; minEvents: number;
}

export interface Tube { id: string; cluster: number; n_events: number; length_km: number; linearity: number;
  radius_km: { min: number; median: number; max: number }; depth_range_km: [number, number]; points: number[][]; radii: number[] }
export interface Plane { id: string; n_events: number; n_inliers: number; strike_deg: number; dip_deg: number;
  dip_unconstrained_deg: number; rms_residual_km: number; confidence: string; polygon: number[][];
  length_along_strike_km: number; width_down_dip_km: number; depth_range_km: [number, number];
  normal_bootstrap_deg: { median: number; p95: number }; warnings: string[]; focal_mechanism_check?: unknown }
export interface Structure { id: string; n_events: number; n_events_fixed_depth: number | null; volume_km3: number;
  depth_min_km: number; depth_max_km: number; centroid: { lon: number; lat: number; depth_km: number; x_km: number; y_km: number };
  unsupported_volume_fraction: number; possible_smoothing_bridge: boolean; n_substructures_at_half_bandwidth: number | null;
  bootstrap_stability: number | null; max_density_per_km3: number; mean_support_distance_km?: number | null }

export interface Recon {
  label: string; origin: "precomputed" | "preview" | "server";
  meta: Record<string, any>; meshes: MeshData[]; structures: Structure[]; tubes: Tube[]; planes: Plane[];
  density: DensityField | null; serverKey?: string;
}

export interface Assets { boundaries: any; faults: any; places: any; plates?: any; gaps?: any; terrain: Terrain | null }

interface State {
  lang: Lang;
  mode: "static" | "api"; apiBase: string;
  manifest: any | null;
  points: PointColumns | null; pointsTotal: number;
  assets: Assets;
  filters: Filters;
  params: ReconParams;
  region: string; customBbox: [number, number, number, number] | null;
  recon: Recon | null; reconStatus: { state: "idle" | "running" | "error"; progress: number; stage?: string; error?: string };
  exaggeration: number; meshOpacity: number; terrainOpacity: number; tubeRadius: number; colorBy: ColorBy; minVisibleEvents: number;
  layers: Record<LayerKey, boolean>;
  cameraMode: "perspective" | "orthographic"; view: { name: ViewName; n: number }; focus: { bbox: [number, number, number, number]; n: number } | null;
  tool: Tool; toolPts: [number, number][];
  section: { a: [number, number]; b: [number, number]; width: number; clip: boolean } | null;
  selection: { kind: "structure" | "tube" | "plane"; id: string } | null;
  timeline: { enabled: boolean; playing: boolean; mode: "cumulative" | "sliding"; step: "day" | "week" | "month" | "year" | "custom";
    windowDays: number; t: number; animateDensity: boolean };
  panelOpen: boolean;
  paramsDirty: boolean;
  set: (p: Partial<State>) => void;
  setFilters: (p: Partial<Filters>) => void;
  setParams: (p: Partial<ReconParams>) => void;
  setLayer: (k: LayerKey, v: boolean) => void;
  setTimeline: (p: Partial<State["timeline"]>) => void;
  requestView: (name: ViewName) => void;
}

export const DEFAULT_PARAMS: ReconParams = {
  iso: true, tubes: true, planes: true, threshold: 0.6, bandwidthH: 8, bandwidthV: 4, kernel: "anisotropic",
  weighting: "uniform", fixedDepthMode: "inflate", resolution: 4, smoothing: 8, minEvents: 15,
};

export const useAtlas = create<State>((set) => ({
  lang: "tr",
  mode: "static", apiBase: "",
  manifest: null,
  points: null, pointsTotal: 0,
  assets: { boundaries: null, faults: null, places: null, terrain: null },
  filters: { start: "2014-01-01", end: "2026-12-31", minMag: 0, maxMag: 10, minDepth: 0, maxDepth: 200, sources: [], hideFixed: false },
  params: { ...DEFAULT_PARAMS },
  region: "turkiye", customBbox: null,
  recon: null, reconStatus: { state: "idle", progress: 0 },
  exaggeration: 5, meshOpacity: 0.92, terrainOpacity: 0.42, tubeRadius: 1, colorBy: "depth", minVisibleEvents: 15,
  layers: { points: false, volumes: true, tubes: false, planes: false, faults: true, faultSurfaces: false, plates: false, gaps: false, terrain: true, labels: true, depthGrid: false, boundaries: true, live: true },
  cameraMode: "perspective", view: { name: "default", n: 0 }, focus: null,
  tool: "none", toolPts: [],
  section: null,
  selection: null,
  timeline: { enabled: false, playing: false, mode: "cumulative", step: "month", windowDays: 365, t: 0, animateDensity: false },
  panelOpen: true,
  paramsDirty: false,
  set: (p) => set(p),
  setFilters: (p) => set((s) => ({ filters: { ...s.filters, ...p } })),
  setParams: (p) => set((s) => ({ params: { ...s.params, ...p }, paramsDirty: true })),
  setLayer: (k, v) => set((s) => ({ layers: { ...s.layers, [k]: v } })),
  setTimeline: (p) => set((s) => ({ timeline: { ...s.timeline, ...p } })),
  requestView: (name) => set((s) => ({ view: { name, n: s.view.n + 1 } })),
}));

export const EPOCH_MS = Date.UTC(1970, 0, 1);
export const dateToDays = (iso: string) => (Date.parse(iso + (iso.length <= 10 ? "T00:00:00Z" : "")) - EPOCH_MS) / 86400000;
export const daysToDate = (d: number) => new Date(EPOCH_MS + d * 86400000).toISOString().slice(0, 10);
