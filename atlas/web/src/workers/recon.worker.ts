/// <reference lib="webworker" />
// In-browser reconstruction worker: 3D KDE (Method A), isosurface extraction (Method B),
// re-thresholding of precomputed density fields, and cross-section sampling.
// Runs off the main thread; every request carries an id so stale results can be dropped.
import { edgeTable, triTable } from "three/examples/jsm/objects/MarchingCubes.js";

interface Pts { x: Float32Array; y: Float32Array; z: Float32Array; t: Float32Array; mag: Float32Array; flags: Uint8Array; n: number }
interface Grid { x0: number; y0: number; z0: number; dx: number; dy: number; dz: number; nx: number; ny: number; nz: number }
interface Filter { tMin: number; tMax: number; magMin: number; magMax: number; depthMin: number; depthMax: number; hideFixed?: boolean;
  bbox?: { xmin: number; xmax: number; ymin: number; ymax: number } }

let P: Pts | null = null;
let cancelled = new Set<number>();

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function select(f: Filter, fixedMode: "include" | "inflate" | "exclude" = "include") {
  const out: number[] = [];
  if (!P) return out;
  const { x, y, z, t, mag, flags } = P;
  for (let i = 0; i < P.n; i++) {
    const d = -z[i];
    if (t[i] < f.tMin || t[i] > f.tMax || mag[i] < f.magMin || mag[i] > f.magMax || d < f.depthMin || d > f.depthMax) continue;
    if ((f.hideFixed || fixedMode === "exclude") && flags[i] & 1) continue;
    if (f.bbox && (x[i] < f.bbox.xmin || x[i] > f.bbox.xmax || y[i] < f.bbox.ymin || y[i] > f.bbox.ymax)) continue;
    out.push(i);
  }
  return out;
}

// ------------------------------------------------------------------ KDE
function gaussKernel(sigmaVox: number) {
  const r = Math.max(1, Math.ceil(3.5 * sigmaVox));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-0.5 * (i / sigmaVox) ** 2); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return { k, r };
}

/** Separable blur along one axis of a (nz, ny, nx) array. `reflectTop` mirrors mass at the upper z face (free surface). */
function blurAxis(src: Float32Array, g: Grid, axis: 0 | 1 | 2, sigmaVox: number, reflectTop = false) {
  const { k, r } = gaussKernel(sigmaVox);
  const dst = new Float32Array(src.length);
  const n = axis === 0 ? g.nx : axis === 1 ? g.ny : g.nz;
  const stride = axis === 0 ? 1 : axis === 1 ? g.nx : g.nx * g.ny;
  const line = new Float32Array(n);
  const outer = src.length / n;
  for (let o = 0; o < outer; o++) {
    let base: number;
    if (axis === 0) base = o * g.nx;
    else if (axis === 1) { const iz = Math.floor(o / g.nx), ix = o % g.nx; base = iz * g.nx * g.ny + ix; }
    else base = o;
    let any = false;
    for (let i = 0; i < n; i++) { line[i] = src[base + i * stride]; if (line[i] !== 0) any = true; }
    if (!any) continue;
    for (let i = 0; i < n; i++) {
      const v = line[i];
      if (v === 0) continue;
      for (let j = -r; j <= r; j++) {
        let t = i + j;
        if (t < 0) continue;
        if (t >= n) { if (!reflectTop) continue; t = 2 * n - 1 - t; if (t < 0) continue; }
        dst[base + t * stride] += v * k[j + r];
      }
    }
  }
  return dst;
}

function deposit(g: Grid, idx: number[], weight: (i: number) => number) {
  const a = new Float32Array(g.nx * g.ny * g.nz);
  const { x, y, z } = P!;
  const ztop = g.z0 + g.dz * (g.nz - 1);
  for (const i of idx) {
    const fx = (x[i] - g.x0) / g.dx, fy = (y[i] - g.y0) / g.dy, fz = (Math.min(z[i], ztop) - g.z0) / g.dz;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const ax = fx - ix, ay = fy - iy, az = fz - iz, w = weight(i);
    for (let c = 0; c < 8; c++) {
      const ox = c & 1, oy = (c >> 1) & 1, oz = (c >> 2) & 1;
      const X = ix + ox, Y = iy + oy, Z = iz + oz;
      if (X < 0 || Y < 0 || Z < 0 || X >= g.nx || Y >= g.ny || Z >= g.nz) continue;
      a[(Z * g.ny + Y) * g.nx + X] += w * (ox ? ax : 1 - ax) * (oy ? ay : 1 - ay) * (oz ? az : 1 - az);
    }
  }
  return a;
}

function kde(g: Grid, idx: number[], h: number, v: number, fixedMode: string, fixedSigma: number,
  weighting: string, magBeta: number, tauDays: number) {
  const { flags, mag, t } = P!;
  let w = (_: number) => 1;
  if (weighting === "magnitude" && idx.length) {
    let mean = 0; for (const i of idx) mean += mag[i]; mean /= idx.length;
    let s = 0; for (const i of idx) s += 10 ** (magBeta * (mag[i] - mean));
    const norm = idx.length / s; w = (i) => norm * 10 ** (magBeta * (mag[i] - mean));
  } else if (weighting === "temporal" && idx.length) {
    let tmax = -Infinity; for (const i of idx) tmax = Math.max(tmax, t[i]);
    let s = 0; for (const i of idx) s += Math.exp(-(tmax - t[i]) / tauDays);
    const norm = idx.length / s; w = (i) => norm * Math.exp(-(tmax - t[i]) / tauDays);
  }
  const regular = fixedMode === "inflate" ? idx.filter((i) => !(flags[i] & 1)) : idx;
  const fixed = fixedMode === "inflate" ? idx.filter((i) => flags[i] & 1) : [];
  const out = new Float32Array(g.nx * g.ny * g.nz);
  for (const [set, vz] of [[regular, v], [fixed, Math.sqrt(v * v + fixedSigma * fixedSigma)]] as const) {
    if (!set.length) continue;
    let a = deposit(g, set as number[], w);
    a = blurAxis(a, g, 0, h / g.dx);
    a = blurAxis(a, g, 1, h / g.dy);
    a = blurAxis(a, g, 2, vz / g.dz, true);
    for (let i = 0; i < out.length; i++) out[i] += a[i];
  }
  const vol = g.dx * g.dy * g.dz;
  for (let i = 0; i < out.length; i++) out[i] /= vol;
  return out;
}

function sampleAt(g: Grid, f: Float32Array, x: number, y: number, z: number) {
  const fx = (x - g.x0) / g.dx, fy = (y - g.y0) / g.dy, fz = (z - g.z0) / g.dz;
  const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
  if (ix < 0 || iy < 0 || iz < 0 || ix >= g.nx - 1 || iy >= g.ny - 1 || iz >= g.nz - 1) {
    const X = Math.round(fx), Y = Math.round(fy), Z = Math.round(fz);
    if (X < 0 || Y < 0 || Z < 0 || X >= g.nx || Y >= g.ny || Z >= g.nz) return 0;
    return f[(Z * g.ny + Y) * g.nx + X];
  }
  const ax = fx - ix, ay = fy - iy, az = fz - iz;
  let s = 0;
  for (let c = 0; c < 8; c++) {
    const ox = c & 1, oy = (c >> 1) & 1, oz = (c >> 2) & 1;
    s += f[((iz + oz) * g.ny + iy + oy) * g.nx + ix + ox] * (ox ? ax : 1 - ax) * (oy ? ay : 1 - ay) * (oz ? az : 1 - az);
  }
  return s;
}

function thresholdFromFraction(g: Grid, f: Float32Array, idx: number[], frac: number) {
  const vals: number[] = [];
  const { x, y, z } = P!;
  for (const i of idx) { const v = sampleAt(g, f, x[i], y[i], z[i]); if (v > 0) vals.push(v); }
  if (!vals.length) return Infinity;
  vals.sort((a, b) => a - b);
  return vals[Math.min(vals.length - 1, Math.max(0, Math.floor((1 - frac) * vals.length)))];
}

// ------------------------------------------------------------------ labelling + marching cubes
function label(g: Grid, f: Float32Array, tau: number) {
  const lab = new Int32Array(f.length);
  let n = 0;
  const stack = new Int32Array(f.length);
  const nxy = g.nx * g.ny;
  for (let s = 0; s < f.length; s++) {
    if (f[s] < tau || lab[s]) continue;
    n++; let top = 0; stack[top++] = s; lab[s] = n;
    while (top) {
      const c = stack[--top];
      const ix = c % g.nx, iy = Math.floor(c / g.nx) % g.ny, iz = Math.floor(c / nxy);
      const nb = [ix > 0 ? c - 1 : -1, ix < g.nx - 1 ? c + 1 : -1, iy > 0 ? c - g.nx : -1, iy < g.ny - 1 ? c + g.nx : -1,
        iz > 0 ? c - nxy : -1, iz < g.nz - 1 ? c + nxy : -1];
      for (const m of nb) if (m >= 0 && !lab[m] && f[m] >= tau) { lab[m] = n; stack[top++] = m; }
    }
  }
  return { lab, n };
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

function marchingCubes(g: Grid, f: Float32Array, tau: number, lab: Int32Array) {
  const pos: number[] = [], vlab: number[] = [], idx: number[] = [];
  const cache = new Map<number, number>();
  const nxy = g.nx * g.ny;
  const at = (x: number, y: number, z: number) => (z < 0 || y < 0 || x < 0 || x >= g.nx || y >= g.ny || z >= g.nz) ? 0 : f[(z * g.ny + y) * g.nx + x];
  const vals = new Float32Array(8);
  // iterate cubes including a one-voxel apron so surfaces touching the grid boundary close
  for (let z = -1; z < g.nz; z++) for (let y = -1; y < g.ny; y++) for (let x = -1; x < g.nx; x++) {
    let ci = 0;
    for (let c = 0; c < 8; c++) { const C = CORNERS[c]; vals[c] = at(x + C[0], y + C[1], z + C[2]); if (vals[c] < tau) ci |= 1 << c; }
    const em = edgeTable[ci];
    if (!em) continue;
    const ev: number[] = new Array(12);
    for (let e = 0; e < 12; e++) {
      if (!(em & (1 << e))) continue;
      const [c0, c1] = EDGES[e];
      const A = CORNERS[c0], B = CORNERS[c1];
      const ax = x + A[0], ay = y + A[1], az = z + A[2];
      const axis = A[0] !== B[0] ? 0 : A[1] !== B[1] ? 1 : 2;
      const lx = Math.min(ax, x + B[0]), ly = Math.min(ay, y + B[1]), lz = Math.min(az, z + B[2]);
      const key = (((lz + 1) * (g.ny + 2) + (ly + 1)) * (g.nx + 2) + (lx + 1)) * 3 + axis;
      let vi = cache.get(key);
      if (vi === undefined) {
        const v0 = vals[c0], v1 = vals[c1];
        const tt = Math.abs(v1 - v0) < 1e-20 ? 0.5 : (tau - v0) / (v1 - v0);
        const px = ax + (B[0] - A[0]) * tt, py = ay + (B[1] - A[1]) * tt, pz = az + (B[2] - A[2]) * tt;
        pos.push(g.x0 + px * g.dx, g.y0 + py * g.dy, Math.min(g.z0 + pz * g.dz, 0));
        // structure label from the inside (≥ τ) endpoint
        const inside = v0 >= tau ? A : B;
        const X = x + inside[0], Y = y + inside[1], Z = z + inside[2];
        vlab.push(X >= 0 && Y >= 0 && Z >= 0 && X < g.nx && Y < g.ny && Z < g.nz ? lab[Z * nxy + Y * g.nx + X] : 0);
        vi = pos.length / 3 - 1;
        cache.set(key, vi);
      }
      ev[e] = vi;
    }
    const base = ci * 16;
    for (let i = 0; triTable[base + i] !== -1; i += 3) idx.push(ev[triTable[base + i]], ev[triTable[base + i + 1]], ev[triTable[base + i + 2]]);
  }
  return { pos: new Float32Array(pos), vlab: new Int32Array(vlab), idx: new Uint32Array(idx) };
}

function taubin(pos: Float32Array, idx: Uint32Array, iters: number) {
  if (iters <= 0) return pos;
  const n = pos.length / 3;
  const deg = new Uint32Array(n);
  for (let i = 0; i < idx.length; i++) deg[idx[i]] += 2;
  const off = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + deg[i];
  const nbr = new Uint32Array(off[n]); const fill = off.slice(0, n);
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f], b = idx[f + 1], c = idx[f + 2];
    nbr[fill[a]++] = b; nbr[fill[a]++] = c; nbr[fill[b]++] = a; nbr[fill[b]++] = c; nbr[fill[c]++] = a; nbr[fill[c]++] = b;
  }
  let p = Float32Array.from(pos); const tmp = new Float32Array(p.length);
  for (let it = 0; it < iters; it++) for (const lam of [0.5, -0.53]) {
    for (let i = 0; i < n; i++) {
      const d = off[i + 1] - off[i]; if (!d) { tmp.set(p.subarray(i * 3, i * 3 + 3), i * 3); continue; }
      let sx = 0, sy = 0, sz = 0;
      for (let k = off[i]; k < off[i + 1]; k++) { const j = nbr[k]; sx += p[j * 3]; sy += p[j * 3 + 1]; sz += p[j * 3 + 2]; }
      tmp[i * 3] = p[i * 3] + lam * (sx / d - p[i * 3]);
      tmp[i * 3 + 1] = p[i * 3 + 1] + lam * (sy / d - p[i * 3 + 1]);
      tmp[i * 3 + 2] = Math.min(p[i * 3 + 2] + lam * (sz / d - p[i * 3 + 2]), 0);
    }
    [p] = [Float32Array.from(tmp)];
  }
  return p;
}

function normals(pos: Float32Array, idx: Uint32Array) {
  const n = new Float32Array(pos.length);
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f] * 3, b = idx[f + 1] * 3, c = idx[f + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}

function structuresFrom(g: Grid, f: Float32Array, tau: number, idxEv: number[], minEvents: number, smoothing: number) {
  const { lab, n } = label(g, f, tau);
  const counts = new Int32Array(n + 1), fixedCounts = new Int32Array(n + 1);
  const { x, y, z, flags } = P!;
  for (const i of idxEv) {
    const X = Math.round((x[i] - g.x0) / g.dx), Y = Math.round((y[i] - g.y0) / g.dy), Z = Math.round((z[i] - g.z0) / g.dz);
    if (X < 0 || Y < 0 || Z < 0 || X >= g.nx || Y >= g.ny || Z >= g.nz) continue;
    const l = lab[(Z * g.ny + Y) * g.nx + X]; counts[l]++; if (flags[i] & 1) fixedCounts[l]++;
  }
  const keep = new Uint8Array(n + 1);
  for (let l = 1; l <= n; l++) keep[l] = counts[l] >= minEvents ? 1 : 0;
  const f2 = Float32Array.from(f);
  const vox = new Int32Array(n + 1), zmin = new Float32Array(n + 1).fill(Infinity), zmax = new Float32Array(n + 1).fill(-Infinity);
  const sx = new Float64Array(n + 1), sy = new Float64Array(n + 1);
  for (let i = 0; i < f.length; i++) {
    const l = lab[i];
    if (!l) continue;
    if (!keep[l]) { f2[i] = 0; continue; }
    const iz = Math.floor(i / (g.nx * g.ny)), zc = g.z0 + iz * g.dz;
    vox[l]++; zmin[l] = Math.min(zmin[l], zc); zmax[l] = Math.max(zmax[l], zc);
    sx[l] += g.x0 + (i % g.nx) * g.dx; sy[l] += g.y0 + (Math.floor(i / g.nx) % g.ny) * g.dy;
  }
  const mc = marchingCubes(g, f2, tau, lab);
  const pos = taubin(mc.pos, mc.idx, smoothing);
  // split into per-structure meshes
  const order = Array.from({ length: n }, (_, k) => k + 1).filter((l) => keep[l]).sort((a, b) => counts[b] - counts[a]);
  const rank = new Int32Array(n + 1).fill(-1); order.forEach((l, r) => (rank[l] = r));
  const triBy: number[][] = order.map(() => []);
  for (let t = 0; t < mc.idx.length; t += 3) {
    const l = mc.vlab[mc.idx[t]] || mc.vlab[mc.idx[t + 1]] || mc.vlab[mc.idx[t + 2]];
    const r = l ? rank[l] : -1;
    if (r >= 0) triBy[r].push(mc.idx[t], mc.idx[t + 1], mc.idx[t + 2]);
  }
  const meshes = [], structures = [];
  for (let r = 0; r < order.length; r++) {
    const tris = triBy[r]; if (!tris.length) continue;
    const remap = new Map<number, number>(); const p: number[] = []; const ii = new Uint32Array(tris.length);
    tris.forEach((v, k) => { let m = remap.get(v); if (m === undefined) { m = remap.size; remap.set(v, m); p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } ii[k] = m; });
    const positions = new Float32Array(p);
    const l = order[r], id = `S${String(r + 1).padStart(3, "0")}`;
    meshes.push({ meta: { id, kind: "density_isosurface", n_events: counts[l] }, positions, normals: normals(positions, ii), indices: ii, attributes: {} });
    const cx = sx[l] / vox[l], cy = sy[l] / vox[l];
    structures.push({ id, n_events: counts[l], n_events_fixed_depth: fixedCounts[l], volume_km3: vox[l] * g.dx * g.dy * g.dz,
      depth_min_km: Math.max(0, -zmax[l] - g.dz / 2), depth_max_km: -zmin[l] + g.dz / 2,
      centroid: { x_km: cx, y_km: cy, depth_km: -(zmin[l] + zmax[l]) / 2 },
      unsupported_volume_fraction: null, possible_smoothing_bridge: null, bootstrap_stability: null, max_density_per_km3: null });
  }
  let enclosed = 0;
  for (const i of idxEv) if (sampleAt(g, f, x[i], y[i], z[i]) >= tau) enclosed++;
  return { meshes, structures, enclosed: idxEv.length ? enclosed / idxEv.length : 0 };
}

function decodeQ(q: Uint8Array, lo: number, hi: number) {
  const f = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) f[i] = q[i] ? 10 ** (lo + ((q[i] - 1) / 254) * (hi - lo)) : 0;
  return f;
}

// ------------------------------------------------------------------ cross-section
function section(msg: any) {
  const { a, b, width, filter, density } = msg;
  const dxl = b[0] - a[0], dyl = b[1] - a[1];
  const L = Math.hypot(dxl, dyl) || 1, ux = dxl / L, uy = dyl / L;
  const idx = select(filter);
  const { x, y, z, mag, flags } = P!;
  const dist: number[] = [], depth: number[] = [], m: number[] = [], fx: number[] = [];
  for (const i of idx) {
    const px = x[i] - a[0], py = y[i] - a[1];
    const s = px * ux + py * uy, o = -px * uy + py * ux;
    if (s < 0 || s > L || Math.abs(o) > width / 2) continue;
    dist.push(s); depth.push(-z[i]); m.push(mag[i]); fx.push(flags[i] & 1);
  }
  const maxDepth = msg.maxDepth ?? 60;
  const NW = 320, NH = 140;
  const img = new Float32Array(NW * NH);
  let tau = 0;
  if (density) {
    const g: Grid = density.grid; const f = decodeQ(density.q, density.lo, density.hi); tau = density.tau;
    for (let j = 0; j < NH; j++) for (let i = 0; i < NW; i++) {
      const s = (i + 0.5) / NW * L, d = (j + 0.5) / NH * maxDepth;
      img[j * NW + i] = sampleAt(g, f, a[0] + ux * s, a[1] + uy * s, -d);
    }
  } else {
    // 2D Gaussian KDE in the section plane (σ = 3 km along, 2 km in depth)
    const sh = 3, sv = 2; const cw = L / NW, ch = maxDepth / NH;
    for (let k = 0; k < dist.length; k++) {
      const ci = dist[k] / cw, cj = depth[k] / ch, ri = Math.ceil(3 * sh / cw), rj = Math.ceil(3 * sv / ch);
      for (let j = Math.max(0, Math.floor(cj - rj)); j < Math.min(NH, cj + rj); j++)
        for (let i = Math.max(0, Math.floor(ci - ri)); i < Math.min(NW, ci + ri); i++)
          img[j * NW + i] += Math.exp(-0.5 * (((i + 0.5) * cw - dist[k]) / sh) ** 2 - 0.5 * (((j + 0.5) * ch - depth[k]) / sv) ** 2);
    }
    const norm = 1 / (2 * Math.PI * sh * sv * width);
    for (let i = 0; i < img.length; i++) img[i] *= norm;
  }
  return { length: L, dist: new Float32Array(dist), depth: new Float32Array(depth), mag: new Float32Array(m), fixed: new Uint8Array(fx),
    img, NW, NH, maxDepth, tau, fromField: !!density };
}

ctx.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg.type === "init") { P = msg.points; ctx.postMessage({ type: "ready", id: msg.id }); return; }
    if (msg.type === "cancel") { cancelled.add(msg.target); return; }
    if (!P) throw new Error("points not loaded");
    if (msg.type === "kde") {
      const t0 = performance.now();
      const p = msg.params;
      const idx = select(p.filter, p.fixedMode);
      const pad = 2.5 * p.h;
      const bb = p.filter.bbox;
      const g0 = { x0: bb.xmin - pad, y0: bb.ymin - pad, lx: bb.xmax - bb.xmin + 2 * pad, ly: bb.ymax - bb.ymin + 2 * pad };
      let res = p.res, resV = p.resV;
      const depthMax = p.gridDepth;
      while (Math.ceil(g0.lx / res) * Math.ceil(g0.ly / res) * Math.ceil(depthMax / resV) > p.maxVoxels) { res *= 1.08; resV *= 1.08; }
      const nz = Math.ceil(depthMax / resV);
      const g: Grid = { x0: g0.x0, y0: g0.y0, z0: -resV * (nz - 0.5), dx: res, dy: res, dz: resV,
        nx: Math.ceil(g0.lx / res) + 1, ny: Math.ceil(g0.ly / res) + 1, nz };
      const f = kde(g, idx, p.h, p.v, p.fixedMode, 8, p.weighting, 0.5, 365);
      if (cancelled.has(msg.id)) return;
      const tau = thresholdFromFraction(g, f, idx, p.threshold);
      const r = structuresFrom(g, f, tau, idx, p.minEvents, p.smoothing);
      const q = new Uint8Array(f.length);
      let mx = 0; for (let i = 0; i < f.length; i++) mx = Math.max(mx, f[i]);
      const hi = Math.log10(Math.max(mx, 1e-12)), lo = Math.log10(Math.max(tau, 1e-12)) - 1.5;
      for (let i = 0; i < f.length; i++) q[i] = f[i] <= 10 ** lo ? 0 : Math.min(255, Math.max(1, Math.round(1 + (Math.log10(f[i]) - lo) / (hi - lo) * 254)));
      ctx.postMessage({ type: "kde", id: msg.id, grid: g, tau, nEvents: idx.length, enclosed: r.enclosed, meshes: r.meshes,
        structures: r.structures, density: { grid: g, q, lo, hi, tau }, ms: performance.now() - t0 });
      return;
    }
    if (msg.type === "rethreshold") {
      const d = msg.density; const g: Grid = d.grid;
      const f = decodeQ(d.q, d.lo, d.hi);
      const idx = select(msg.filter);
      const tau = thresholdFromFraction(g, f, idx, msg.threshold);
      const r = structuresFrom(g, f, tau, idx, msg.minEvents, msg.smoothing);
      ctx.postMessage({ type: "rethreshold", id: msg.id, tau, meshes: r.meshes, structures: r.structures, enclosed: r.enclosed });
      return;
    }
    if (msg.type === "section") { ctx.postMessage({ type: "section", id: msg.id, ...section(msg) }); return; }
  } catch (err) {
    ctx.postMessage({ type: "error", id: msg.id, error: String((err as Error)?.message ?? err) });
  }
};
