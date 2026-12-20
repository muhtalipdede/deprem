// Client-side exports (used in static mode, or for geometry currently shown in the browser).
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type { MeshData, PointColumns } from "./formats";
import { daysToDate, useAtlas } from "./store";

export function download(name: string, data: BlobPart, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function exportMetadata() {
  const s = useAtlas.getState();
  return {
    generator: "Türkiye 3D Seismic Atlas (web client)",
    created_utc: new Date().toISOString(),
    data_sources: s.manifest?.summary?.sources ?? null,
    date_range: [s.filters.start, s.filters.end],
    filters: s.filters,
    coordinate_system: s.manifest?.projection ?? { name: "TR-LCC", proj4: "+proj=lcc +lat_1=37 +lat_2=41 +lat_0=39 +lon_0=35 +datum=WGS84 +units=km" },
    units: { length: "km", x: "easting", y: "northing", z: "up (hypocentre z = -depth)", density: "events per km³" },
    vertical_exaggeration_applied_to_geometry: false,
    reconstruction: { origin: s.recon?.origin, label: s.recon?.label, meta_request: s.recon?.meta?.request ?? null,
      isosurface: s.recon?.meta?.isosurface ?? null, grid: s.recon?.meta?.grid ?? null, ui_parameters: s.params },
    integrity: "Density volumes are statistical reconstructions; tubes are geometric summaries of clustered seismicity; " +
      "estimated planes are experimental. None is confirmed fault geometry. No earthquake prediction is implied.",
  };
}

function filteredIndices(p: PointColumns) {
  const { filters: f } = useAtlas.getState();
  const t0 = (Date.parse(f.start + "T00:00:00Z")) / 864e5, t1 = Date.parse(f.end + "T23:59:59Z") / 864e5;
  const out: number[] = [];
  for (let i = 0; i < p.n; i++) {
    const d = -p.z[i];
    if (p.t[i] < t0 || p.t[i] > t1 || p.mag[i] < f.minMag || p.mag[i] > f.maxMag || d < f.minDepth || d > f.maxDepth) continue;
    if (f.hideFixed && p.flags[i] & 1) continue;
    out.push(i);
  }
  return out;
}

const iso = (days: number) => new Date(days * 864e5).toISOString();

export function exportPointsCSV(p: PointColumns) {
  const meta = exportMetadata();
  const lines = Object.entries(meta).map(([k, v]) => `# ${k}: ${JSON.stringify(v)}`);
  lines.push("# note: static-mode export carries no source event identifiers; use the API export for event_id");
  lines.push("time_utc,latitude,longitude,depth_km,magnitude,source,depth_fixed,x_km,y_km");
  for (const i of filteredIndices(p)) {
    lines.push(`${iso(p.t[i])},${p.lat[i].toFixed(4)},${p.lon[i].toFixed(4)},${(-p.z[i]).toFixed(2)},${p.mag[i].toFixed(1)},${p.sources[p.src[i]] ?? ""},${p.flags[i] & 1 ? 1 : 0},${p.x[i].toFixed(3)},${p.y[i].toFixed(3)}`);
  }
  download("earthquakes.csv", lines.join("\n"), "text/csv");
}

export function exportPointsGeoJSON(p: PointColumns) {
  const features = filteredIndices(p).map((i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [+p.lon[i].toFixed(4), +p.lat[i].toFixed(4), +(p.z[i]).toFixed(2)] },
    properties: { time: iso(p.t[i]), depth_km: +(-p.z[i]).toFixed(2), magnitude: +p.mag[i].toFixed(1), source: p.sources[p.src[i]], depth_fixed: !!(p.flags[i] & 1) } }));
  download("earthquakes.geojson", JSON.stringify({ type: "FeatureCollection", metadata: exportMetadata(), features }), "application/geo+json");
}

function meshObjects(meshes: MeshData[]) {
  return meshes.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#f6a93b", transparent: true, opacity: 0.85 }));
    mesh.name = m.meta.id; mesh.userData = m.meta;
    return mesh;
  });
}

export function exportGLB(meshes: MeshData[], extra: THREE.Object3D[] = []) {
  const root = new THREE.Group();
  // glTF is Y-up: rotate the Z-up atlas frame; geometry stays true-scale km.
  root.rotation.x = -Math.PI / 2;
  meshObjects(meshes).forEach((m) => root.add(m));
  extra.forEach((o) => root.add(o));
  root.userData = exportMetadata();
  new GLTFExporter().parse(root, (res) => download("seismic-structures.glb", res as ArrayBuffer, "model/gltf-binary"),
    (err) => console.error(err), { binary: true });
}

export function exportOBJ(meshes: MeshData[]) {
  const out = [`# ${JSON.stringify(exportMetadata())}`, "# units km; x east, y north, z up"];
  let off = 1;
  for (const m of meshes) {
    out.push(`o ${m.meta.id}`);
    for (let i = 0; i < m.positions.length; i += 3) out.push(`v ${m.positions[i].toFixed(3)} ${m.positions[i + 1].toFixed(3)} ${m.positions[i + 2].toFixed(3)}`);
    for (let i = 0; i < m.normals.length; i += 3) out.push(`vn ${m.normals[i].toFixed(4)} ${m.normals[i + 1].toFixed(4)} ${m.normals[i + 2].toFixed(4)}`);
    for (let i = 0; i < m.indices.length; i += 3) { const a = m.indices[i] + off, b = m.indices[i + 1] + off, c = m.indices[i + 2] + off; out.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`); }
    off += m.positions.length / 3;
  }
  download("seismic-structures.obj", out.join("\n"), "text/plain");
}

export function exportVTK(meshes: MeshData[]) {
  const nv = meshes.reduce((s, m) => s + m.positions.length / 3, 0), nf = meshes.reduce((s, m) => s + m.indices.length / 3, 0);
  const out = ["# vtk DataFile Version 3.0", "Turkiye Seismic Atlas structures (km)", "ASCII", "DATASET POLYDATA", `POINTS ${nv} float`];
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) out.push(`${m.positions[i]} ${m.positions[i + 1]} ${m.positions[i + 2]}`);
  out.push(`POLYGONS ${nf} ${nf * 4}`);
  let off = 0;
  for (const m of meshes) { for (let i = 0; i < m.indices.length; i += 3) out.push(`3 ${m.indices[i] + off} ${m.indices[i + 1] + off} ${m.indices[i + 2] + off}`); off += m.positions.length / 3; }
  out.push(`POINT_DATA ${nv}`, "SCALARS structure_index int 1", "LOOKUP_TABLE default");
  meshes.forEach((m, k) => { for (let i = 0; i < m.positions.length / 3; i++) out.push(String(k)); });
  download("seismic-structures.vtk", out.join("\n"), "text/plain");
}

function decodeField(d: NonNullable<ReturnType<typeof useAtlas.getState>["recon"]>["density"]) {
  const f = new Float32Array(d!.q.length);
  for (let i = 0; i < f.length; i++) f[i] = d!.q[i] ? 10 ** (d!.lo + ((d!.q[i] - 1) / 254) * (d!.hi - d!.lo)) : 0;
  return f;
}

export function exportVTI() {
  const d = useAtlas.getState().recon?.density;
  if (!d) return;
  const g = d.grid, f = decodeField(d);
  let bin = ""; const bytes = new Uint8Array(4 + f.byteLength);
  new DataView(bytes.buffer).setUint32(0, f.byteLength, true); bytes.set(new Uint8Array(f.buffer), 4);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const ext = `0 ${g.nx - 1} 0 ${g.ny - 1} 0 ${g.nz - 1}`;
  const xml = `<?xml version="1.0"?>\n<!-- ${JSON.stringify({ ...exportMetadata(), note: "density decoded from 8-bit log quantisation" }).replace(/--/g, "- -")} -->\n` +
    `<VTKFile type="ImageData" version="0.1" byte_order="LittleEndian" header_type="UInt32"><ImageData WholeExtent="${ext}" Origin="${g.x0} ${g.y0} ${g.z0}" Spacing="${g.dx} ${g.dy} ${g.dz}">` +
    `<Piece Extent="${ext}"><PointData Scalars="density_per_km3"><DataArray type="Float32" Name="density_per_km3" format="binary">${btoa(bin)}</DataArray></PointData></Piece></ImageData></VTKFile>`;
  download("seismic-density.vti", xml, "application/xml");
}

export function exportNPY() {
  const d = useAtlas.getState().recon?.density;
  if (!d) return;
  const f = decodeField(d), g = d.grid;
  let hdr = `{'descr': '<f4', 'fortran_order': False, 'shape': (${g.nz}, ${g.ny}, ${g.nx}), }`;
  const total = 10 + hdr.length + 1; hdr += " ".repeat((64 - (total % 64)) % 64) + "\n";
  const head = new Uint8Array(10 + hdr.length);
  head.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]); new DataView(head.buffer).setUint16(8, hdr.length, true);
  for (let i = 0; i < hdr.length; i++) head[10 + i] = hdr.charCodeAt(i);
  download("seismic-density.npy", new Blob([head, f.buffer]));
  download("seismic-density.json", JSON.stringify({ ...exportMetadata(), grid: g, axes: "array[z, y, x]; z0 is the deepest layer" }, null, 1), "application/json");
}

export function exportParams() {
  download("reconstruction-parameters.json", JSON.stringify(exportMetadata(), null, 1), "application/json");
}

export function screenshot(scale = 2) {
  const h = (window as any).__atlasGL as { gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera } | undefined;
  if (!h) return;
  const prev = h.gl.getPixelRatio();
  h.gl.setPixelRatio(Math.min(prev * scale, 4));
  h.gl.render(h.scene, h.camera);
  h.gl.domElement.toBlob((b) => { if (b) download(`seismic-atlas-${daysToDate(Date.now() / 864e5)}.png`, b, "image/png"); h.gl.setPixelRatio(prev); }, "image/png");
}
