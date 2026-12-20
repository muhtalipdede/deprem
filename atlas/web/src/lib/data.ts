// Data access: static precomputed files (public/data) or the FastAPI backend.
import { concatPoints, decodeDensity, decodeMeshes, decodePoints, decodeTerrain, type PointColumns } from "./formats";
import type { Filters, Recon, ReconParams } from "./store";

const BASE = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/data";
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

export async function fetchBuf(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  if (url.endsWith(".gz")) {
    // Static hosts may or may not set Content-Encoding; inflate only if the payload is still gzip.
    const buf = await r.arrayBuffer();
    const head = new Uint8Array(buf, 0, 2);
    if (head[0] === 0x1f && head[1] === 0x8b) {
      const ds = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")));
      return ds.arrayBuffer();
    }
    return buf;
  }
  return r.arrayBuffer();
}

async function fetchJSON<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

export async function detectMode(): Promise<"api" | "static"> {
  if (!API_BASE) return "static";
  try {
    const r = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(2500) });
    return r.ok ? "api" : "static";
  } catch {
    return "static";
  }
}

export async function loadManifest(mode: "api" | "static") {
  const manifest = await fetchJSON(`${BASE}/manifest.json`).catch(() => null);
  if (mode === "api") {
    const [meta, summary] = await Promise.all([fetchJSON(`${API_BASE}/api/meta`), fetchJSON(`${API_BASE}/api/catalog/summary`)]);
    return { ...(manifest ?? {}), regions: meta.regions, disclaimer: meta.disclaimer, projection: meta.projection, summary, mode: "api" };
  }
  return manifest;
}

/** Progressive point loading: largest magnitudes first; `onChunk` receives the growing set. */
export async function loadPoints(mode: "api" | "static", manifest: any, onChunk: (p: PointColumns, total: number) => void,
  filters?: Filters) {
  const parts: PointColumns[] = [];
  if (mode === "static") {
    for (const name of manifest.points.chunks as string[]) {
      parts.push(decodePoints(await fetchBuf(`${BASE}/points/${name}`)));
      onChunk(concatPoints(parts), manifest.points.total);
    }
    return;
  }
  const limit = 100_000;
  let offset = 0, total = Infinity;
  const q = new URLSearchParams({ start: filters?.start ?? "2014-01-01" });
  while (offset < total) {
    q.set("offset", String(offset)); q.set("limit", String(limit));
    const p = decodePoints(await fetchBuf(`${API_BASE}/api/catalog/points?${q}`));
    total = p.total; offset += limit;
    parts.push(p);
    onChunk(concatPoints(parts), total);
    if (p.n === 0) break;
  }
}

export async function loadAssets(mode: "api" | "static") {
  const geo = mode === "api" ? `${API_BASE}/api/geo` : `${BASE}/geo`;
  const [boundaries, faults, places, terrainBuf] = await Promise.all([
    fetchJSON(`${geo}/boundaries${mode === "api" ? "" : ".json"}`),
    fetchJSON(`${geo}/faults${mode === "api" ? "" : ".json"}`),
    fetchJSON(`${geo}/places${mode === "api" ? "" : ".json"}`),
    fetchBuf(`${geo}/terrain.bin`).catch(() => null),
  ]);
  const plates = await fetchJSON(`${BASE}/geo/plates.json`).catch(() => null);
  const gaps = await fetchJSON(`${BASE}/geo/gaps.json`).catch(() => null);
  return { boundaries, faults, places, plates, gaps, terrain: terrainBuf ? decodeTerrain(terrainBuf) : null };
}

export async function loadPrecomputed(name: string): Promise<Recon> {
  const d = `${BASE}/recon/${name}`;
  const [meta, meshBuf, tubes, planes, densBuf] = await Promise.all([
    fetchJSON(`${d}/meta.json`), fetchBuf(`${d}/meshes.bin.gz`), fetchJSON(`${d}/tubes.json`), fetchJSON(`${d}/planes.json`),
    fetchBuf(`${d}/density.bin.gz`).catch(() => null),
  ]);
  const { meshes } = decodeMeshes(meshBuf);
  return { label: name, origin: "precomputed", meta, meshes, structures: meta.structures ?? [], tubes, planes,
    density: densBuf ? decodeDensity(densBuf) : null };
}

export function buildServerRequest(p: ReconParams, f: Filters, region: string | null, bbox: number[] | null) {
  return {
    filter: { start: f.start, end: f.end, min_magnitude: f.minMag > 0 ? f.minMag : null, max_magnitude: f.maxMag < 10 ? f.maxMag : null,
      min_depth_km: f.minDepth > 0 ? f.minDepth : null, max_depth_km: f.maxDepth < 200 ? f.maxDepth : null,
      sources: f.sources.length ? f.sources : null },
    region: bbox ? null : region === "turkiye" ? null : region, bbox,
    algorithms: [p.iso && "isosurface", p.tubes && "tubes", p.planes && "planes"].filter(Boolean),
    resolution_km: p.resolution, bootstrap: 8,
    kde: { bandwidth_h_km: p.bandwidthH, bandwidth_v_km: p.bandwidthV, kernel: p.kernel, weighting: p.weighting,
      fixed_depth_mode: p.fixedDepthMode },
    iso: { threshold: p.threshold, smoothing_iterations: p.smoothing, min_events: p.minEvents },
  };
}

export async function runServerRecon(body: any, onProgress: (f: number, stage?: string) => void, signal: AbortSignal): Promise<Recon> {
  const sub = await fetchJSON(`${API_BASE}/api/reconstruct`, { method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" }, signal });
  const key = sub.job_id as string;
  const abort = () => fetch(`${API_BASE}/api/jobs/${key}`, { method: "DELETE" });
  signal.addEventListener("abort", abort);
  try {
    while (true) {
      const st = await fetchJSON(`${API_BASE}/api/jobs/${key}`, { signal });
      if (st.state === "done") break;
      if (st.state === "error" || st.state === "unknown") throw new Error(st.error ?? "job failed");
      onProgress(st.progress ?? 0, st.stage);
      await new Promise((r) => setTimeout(r, 600));
    }
  } finally {
    signal.removeEventListener("abort", abort);
  }
  const r = `${API_BASE}/api/results/${key}`;
  const [meta, meshBuf, tubes, planes, densBuf] = await Promise.all([
    fetchJSON(`${r}/meta`, { signal }), fetchBuf(`${r}/meshes`, signal), fetchJSON(`${r}/tubes`, { signal }),
    fetchJSON(`${r}/planes`, { signal }), fetchBuf(`${r}/density`, signal).catch(() => null),
  ]);
  return { label: key, origin: "server", serverKey: key, meta, meshes: decodeMeshes(meshBuf).meshes,
    structures: meta.structures ?? [], tubes, planes, density: densBuf ? decodeDensity(densBuf) : null };
}

export function exportUrl(key: string, format: string) {
  return `${API_BASE}/api/results/${key}/export?format=${format}`;
}

export function catalogExportUrl(format: "csv" | "geojson", f: Filters, bbox?: number[] | null) {
  const q = new URLSearchParams({ format, start: f.start, end: f.end });
  if (f.minMag > 0) q.set("min_mag", String(f.minMag));
  if (f.maxMag < 10) q.set("max_mag", String(f.maxMag));
  if (f.minDepth > 0) q.set("min_depth", String(f.minDepth));
  if (f.maxDepth < 200) q.set("max_depth", String(f.maxDepth));
  if (bbox) q.set("bbox", bbox.join(","));
  return `${API_BASE}/api/catalog/export?${q}`;
}
