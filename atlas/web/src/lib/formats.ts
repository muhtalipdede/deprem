// Decoders for the atlas binary containers (SAP1 points, SAM1 meshes, SAD1 density, SAT1 terrain).

function header(buf: ArrayBuffer, magic: string) {
  const dv = new DataView(buf);
  const m = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (m !== magic) throw new Error(`bad container: expected ${magic}, got ${m}`);
  const len = dv.getUint32(4, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len)));
  return { json, body: 8 + len };
}

export interface PointColumns {
  n: number;
  x: Float32Array; y: Float32Array; z: Float32Array; mag: Float32Array; t: Float32Array;
  lon: Float32Array; lat: Float32Array; flags: Uint8Array; src: Uint8Array;
  sources: string[];
}

export function decodePoints(buf: ArrayBuffer): PointColumns & { total: number; offset: number } {
  const { json, body } = header(buf, "SAP1");
  const col = (name: string) => json.columns.find((c: { name: string }) => c.name === name);
  const f32 = (name: string) => { const c = col(name); return new Float32Array(buf.slice(body + c.offset, body + c.offset + c.length)); };
  const u8 = (name: string) => { const c = col(name); return new Uint8Array(buf.slice(body + c.offset, body + c.offset + c.length)); };
  return { n: json.n, total: json.total ?? json.n, offset: json.offset ?? 0, sources: json.sources,
    x: f32("x"), y: f32("y"), z: f32("z"), mag: f32("mag"), t: f32("t"), lon: f32("lon"), lat: f32("lat"),
    flags: u8("flags"), src: u8("src") };
}

export function concatPoints(parts: PointColumns[]): PointColumns {
  const n = parts.reduce((s, p) => s + p.n, 0);
  const cat = <T extends Float32Array | Uint8Array>(k: keyof PointColumns, Ctor: new (n: number) => T) => {
    const out = new Ctor(n); let o = 0;
    for (const p of parts) { out.set(p[k] as T, o); o += p.n; }
    return out;
  };
  return { n, sources: parts[0]?.sources ?? [], x: cat("x", Float32Array), y: cat("y", Float32Array), z: cat("z", Float32Array),
    mag: cat("mag", Float32Array), t: cat("t", Float32Array), lon: cat("lon", Float32Array), lat: cat("lat", Float32Array),
    flags: cat("flags", Uint8Array), src: cat("src", Uint8Array) };
}

export interface MeshData {
  meta: Record<string, unknown> & { id: string; kind?: string };
  positions: Float32Array; normals: Float32Array; indices: Uint32Array;
  attributes: Record<string, Float32Array>;
}

export function decodeMeshes(buf: ArrayBuffer): { meshes: MeshData[]; extra: Record<string, unknown> } {
  const { json, body } = header(buf, "SAM1");
  const get = <T>(rec: { offset: number; length: number }, C: new (b: ArrayBuffer) => T) =>
    new C(buf.slice(body + rec.offset, body + rec.offset + rec.length));
  const meshes = json.meshes.map((e: any) => ({
    meta: e.meta, positions: get(e.positions, Float32Array), normals: get(e.normals, Float32Array),
    indices: get(e.indices, Uint32Array),
    attributes: Object.fromEntries(Object.entries(e.attributes).map(([k, r]: [string, any]) => [k, get(r, Float32Array)])),
  }));
  const { meshes: _m, ...extra } = json;
  return { meshes, extra };
}

export interface GridSpec { x0: number; y0: number; z0: number; dx: number; dy: number; dz: number; nx: number; ny: number; nz: number }
export interface DensityField { grid: GridSpec; q: Uint8Array; lo: number; hi: number; tau: number }

export function decodeDensity(buf: ArrayBuffer): DensityField {
  const { json, body } = header(buf, "SAD1");
  return { grid: json.grid, q: new Uint8Array(buf.slice(body)), lo: json.log10_lo, hi: json.log10_hi, tau: json.tau_per_km3 };
}

export interface Terrain { x0: number; y0: number; dx: number; nx: number; ny: number; heights: Int16Array; attribution: string }

export function decodeTerrain(buf: ArrayBuffer): Terrain {
  const { json, body } = header(buf, "SAT1");
  return { ...json, heights: new Int16Array(buf.slice(body)) };
}
