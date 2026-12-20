// Orchestrates data loading and reconstructions (precomputed, in-browser preview, or server jobs).
import { bboxToXY } from "./projection";
import { buildServerRequest, detectMode, loadAssets, loadManifest, loadPoints, loadPrecomputed, runServerRecon } from "./data";
import { dateToDays, useAtlas, type Recon } from "./store";
import { initWorkerPoints, workerCall } from "./worker";

let serverAbort: AbortController | null = null;

export async function bootstrap() {
  const s = useAtlas.getState();
  const mode = await detectMode();
  const manifest = await loadManifest(mode);
  const end = manifest?.summary?.time_range?.[1]?.slice(0, 10) ?? "2026-12-31";
  const start = manifest?.catalog_filter?.start ?? "2014-01-01";
  s.set({ mode, manifest, filters: { ...s.filters, start, end }, timeline: { ...s.timeline, t: dateToDays(end) } });
  loadAssets(mode).then((assets) => useAtlas.getState().set({ assets })).catch((e) => console.error("assets", e));
  loadRegionDefault("turkiye").catch((e) => console.error("recon", e));
  let last = 0;
  await loadPoints(mode, manifest, (p, total) => {
    useAtlas.getState().set({ points: p, pointsTotal: total });
    last = p.n;
  }, useAtlas.getState().filters);
  const pts = useAtlas.getState().points;
  if (pts) await initWorkerPoints(pts);
  return last;
}

const precomputedName = (region: string) => (region === "turkiye" ? "national" : region);

function paramsAreDefault() {
  const { paramsDirty, filters: f, manifest } = useAtlas.getState();
  const end = manifest?.summary?.time_range?.[1]?.slice(0, 10);
  return !paramsDirty && f.minMag === 0 && f.maxMag === 10 && f.minDepth === 0 && f.maxDepth === 200
    && f.start === (manifest?.catalog_filter?.start ?? f.start) && (!end || f.end >= end) && !f.sources.length;
}

export async function loadRegionDefault(region: string) {
  const s = useAtlas.getState();
  const name = precomputedName(region);
  if (s.manifest?.recons?.[name]) {
    s.set({ reconStatus: { state: "running", progress: 0.2, stage: "load" } });
    const r = await loadPrecomputed(name);
    const k = r.meta?.request?.kde ?? {}, iso = r.meta?.request?.iso ?? {};
    useAtlas.getState().set({ recon: r, reconStatus: { state: "idle", progress: 1 }, selection: null, paramsDirty: false,
      params: { ...useAtlas.getState().params, resolution: r.meta?.request?.resolution_km ?? s.params.resolution,
        bandwidthH: k.bandwidth_h_km ?? s.params.bandwidthH, bandwidthV: k.bandwidth_v_km ?? s.params.bandwidthV,
        kernel: k.kernel ?? s.params.kernel, fixedDepthMode: k.fixed_depth_mode ?? s.params.fixedDepthMode,
        weighting: k.weighting ?? s.params.weighting, threshold: iso.threshold ?? s.params.threshold,
        minEvents: iso.min_events ?? s.params.minEvents, smoothing: iso.smoothing_iterations ?? s.params.smoothing } });
    return;
  }
  await recompute();
}

export async function selectRegion(region: string) {
  const s = useAtlas.getState();
  s.set({ region, customBbox: null, selection: null });
  s.requestView("default");
  if (paramsAreDefault()) await loadRegionDefault(region);
  else await recompute();
}

function currentBbox(): [number, number, number, number] {
  const s = useAtlas.getState();
  return s.customBbox ?? s.manifest?.regions?.[s.region]?.bbox ?? [25.5, 35.5, 45, 42.3];
}

/** Recompute with current parameters: on the server when available, otherwise in the browser worker. */
export async function recompute(opts: { preferPreview?: boolean } = {}) {
  const s = useAtlas.getState();
  if (s.mode === "api" && !opts.preferPreview) return recomputeServer();
  return recomputePreview();
}

export async function recomputePreview(window?: { tMin: number; tMax: number; res?: number }) {
  const s = useAtlas.getState();
  if (!s.points) return;
  const bb = currentBbox();
  const xy = bboxToXY(bb);
  const p = s.params, f = s.filters;
  const w = xy.xmax - xy.xmin;
  if (!window) s.set({ reconStatus: { state: "running", progress: 0.1, stage: "kde" } });
  try {
    const r = await workerCall("kde", { params: {
      filter: { tMin: window?.tMin ?? dateToDays(f.start), tMax: window?.tMax ?? dateToDays(f.end) + 1, magMin: f.minMag, magMax: f.maxMag,
        depthMin: f.minDepth, depthMax: f.maxDepth, bbox: xy },
      res: window?.res ?? Math.max(p.resolution, w / 420), resV: Math.max(p.resolution, w / 420) / 2, gridDepth: 60,
      maxVoxels: window ? 1_500_000 : 4_000_000,
      h: p.bandwidthH, v: p.kernel === "isotropic" ? p.bandwidthH : p.bandwidthV, fixedMode: p.fixedDepthMode,
      weighting: p.weighting, threshold: p.threshold, minEvents: p.minEvents, smoothing: window ? 3 : p.smoothing,
    } });
    const recon: Recon = {
      label: window ? "timeline" : "preview", origin: "preview",
      meta: { grid: r.grid, isosurface: { tau_per_km3: r.tau, n_structures: r.structures.length, fraction_events_enclosed: r.enclosed },
        data: { n_events: r.nEvents }, timing_ms: r.ms, preview: true,
        request: { region: s.region, bbox: bb, kde: { bandwidth_h_km: p.bandwidthH, bandwidth_v_km: p.bandwidthV, kernel: p.kernel === "adaptive" ? "anisotropic" : p.kernel,
          fixed_depth_mode: p.fixedDepthMode, weighting: p.weighting }, iso: { threshold: p.threshold, min_events: p.minEvents }, window } },
      meshes: r.meshes, structures: r.structures, tubes: window ? (s.recon?.tubes ?? []) : [], planes: window ? (s.recon?.planes ?? []) : [],
      density: r.density,
    };
    useAtlas.getState().set({ recon, reconStatus: { state: "idle", progress: 1 }, selection: null });
  } catch (e) {
    if ((e as Error).message !== "superseded") useAtlas.getState().set({ reconStatus: { state: "error", progress: 0, error: String(e) } });
  }
}

export async function recomputeServer() {
  const s = useAtlas.getState();
  serverAbort?.abort();
  serverAbort = new AbortController();
  const body = buildServerRequest(s.params, s.filters, s.customBbox ? null : s.region, s.customBbox);
  s.set({ reconStatus: { state: "running", progress: 0.02, stage: "queued" } });
  try {
    const r = await runServerRecon(body, (p, stage) => useAtlas.getState().set({ reconStatus: { state: "running", progress: p, stage } }),
      serverAbort.signal);
    useAtlas.getState().set({ recon: r, reconStatus: { state: "idle", progress: 1 }, selection: null });
  } catch (e) {
    if ((e as Error).name !== "AbortError") useAtlas.getState().set({ reconStatus: { state: "error", progress: 0, error: String(e) } });
  }
}

export function cancelRecon() {
  serverAbort?.abort();
  useAtlas.getState().set({ reconStatus: { state: "idle", progress: 0 } });
}

/** Re-extract isosurfaces from the current density field at a new threshold (fast, in the worker). */
export async function rethreshold() {
  const s = useAtlas.getState();
  const d = s.recon?.density;
  if (!d || !s.recon) return recompute({ preferPreview: true });
  const f = s.filters;
  try {
    const r = await workerCall("rethreshold", { density: d, threshold: s.params.threshold, minEvents: s.params.minEvents,
      smoothing: s.params.smoothing, filter: { tMin: dateToDays(f.start), tMax: dateToDays(f.end) + 1, magMin: f.minMag, magMax: f.maxMag,
        depthMin: f.minDepth, depthMax: f.maxDepth, hideFixed: s.params.fixedDepthMode === "exclude" } });
    const cur = useAtlas.getState().recon!;
    useAtlas.getState().set({ recon: { ...cur, origin: cur.origin === "precomputed" ? "preview" : cur.origin, label: cur.label + "·τ",
      meshes: r.meshes, structures: r.structures,
      meta: { ...cur.meta, isosurface: { ...cur.meta.isosurface, tau_per_km3: r.tau, n_structures: r.structures.length,
        fraction_events_enclosed: r.enclosed }, rethresholded: true } }, selection: null });
  } catch (e) {
    if ((e as Error).message !== "superseded") console.error(e);
  }
}
