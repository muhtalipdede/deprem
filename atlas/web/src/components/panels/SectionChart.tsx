"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { depthColor } from "@/lib/colors";
import { download, exportMetadata } from "@/lib/exporters";
import { fmtNum, useT } from "@/lib/i18n";
import { toLonLat } from "@/lib/projection";
import { dateToDays, useAtlas } from "@/lib/store";
import { workerCall } from "@/lib/worker";
import { Button } from "./ui";

interface SectionData { length: number; dist: Float32Array; depth: Float32Array; mag: Float32Array; fixed: Uint8Array;
  img: Float32Array; NW: number; NH: number; maxDepth: number; tau: number; fromField: boolean }

/** Marching squares: contour segments of img at level τ (in chart pixel units). */
function contour(img: Float32Array, NW: number, NH: number, tau: number) {
  const seg: number[][] = [];
  const v = (i: number, j: number) => img[j * NW + i];
  const lerp = (a: number, b: number) => (tau - a) / (b - a || 1e-12);
  for (let j = 0; j < NH - 1; j++) for (let i = 0; i < NW - 1; i++) {
    const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
    const pts: number[][] = [];
    if ((a >= tau) !== (b >= tau)) pts.push([i + lerp(a, b), j]);
    if ((b >= tau) !== (c >= tau)) pts.push([i + 1, j + lerp(b, c)]);
    if ((c >= tau) !== (d >= tau)) pts.push([i + 1 - lerp(c, d), j + 1]);
    if ((d >= tau) !== (a >= tau)) pts.push([i, j + 1 - lerp(d, a)]);
    if (pts.length >= 2) seg.push([...pts[0], ...pts[1]]);
    if (pts.length === 4) seg.push([...pts[2], ...pts[3]]);
  }
  return seg;
}

export default function SectionChart() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const section = useAtlas((s) => s.section);
  const recon = useAtlas((s) => s.recon);
  const filters = useAtlas((s) => s.filters);
  const points = useAtlas((s) => s.points);
  const [data, setData] = useState<SectionData | null>(null);
  const [href, setHref] = useState<string>("");
  const [evHref, setEvHref] = useState<string>("");
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!section || !points) return;
    const f = filters;
    workerCall<SectionData>("section", { a: section.a, b: section.b, width: section.width, maxDepth: 60,
      filter: { tMin: dateToDays(f.start), tMax: dateToDays(f.end) + 1, magMin: f.minMag, magMax: f.maxMag, depthMin: f.minDepth, depthMax: f.maxDepth, hideFixed: f.hideFixed },
      density: recon?.density ?? null }).then(setData).catch(() => {});
  }, [section, recon, filters, points]);

  // density heat-map rendered to an offscreen canvas and embedded as an image
  useEffect(() => {
    if (!data) return;
    const c = document.createElement("canvas"); c.width = data.NW; c.height = data.NH;
    const ctx = c.getContext("2d")!; const im = ctx.createImageData(data.NW, data.NH);
    let mx = 0; for (const v of data.img) mx = Math.max(mx, v);
    for (let k = 0; k < data.img.length; k++) {
      const v = data.img[k] > 0 ? Math.max(0, Math.log10(data.img[k] / mx) + 3) / 3 : 0;
      im.data[k * 4] = 255 * Math.min(1, v * 1.3); im.data[k * 4 + 1] = 140 * v * v; im.data[k * 4 + 2] = 40 * v; im.data[k * 4 + 3] = 255 * Math.min(0.85, v);
    }
    ctx.putImageData(im, 0, 0);
    setHref(c.toDataURL());
    // events: rasterised (sections can hold tens of thousands of hypocentres)
    const S = 2, ew = 698 * S, eh = 250 * S;
    const e = document.createElement("canvas"); e.width = ew; e.height = eh;
    const ec = e.getContext("2d")!; const col = new THREE.Color();
    const order = Array.from(data.mag.keys()).sort((a, b) => data.mag[a] - data.mag[b]);
    for (const i of order) {
      const x = (data.dist[i] / data.length) * ew, y = (data.depth[i] / data.maxDepth) * eh;
      const r = (0.8 + Math.max(data.mag[i] - 1, 0) * 0.7) * S;
      ec.beginPath(); ec.arc(x, y, r, 0, Math.PI * 2);
      if (data.fixed[i]) { ec.strokeStyle = "rgba(154,167,189,0.35)"; ec.lineWidth = 0.6 * S; ec.stroke(); }
      else { depthColor(data.depth[i], col); ec.fillStyle = `rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},0.55)`; ec.fill(); }
    }
    setEvHref(e.toDataURL());
  }, [data]);

  const planeLines = useMemo(() => {
    if (!section || !recon) return [];
    const [ax, ay] = section.a, [bx, by] = section.b, L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
    // intersect each estimated-plane polygon with the vertical section plane
    return recon.planes.flatMap((p) => {
      const pts: [number, number][] = [];
      const poly = p.polygon;
      for (let i = 0; i < poly.length; i++) {
        const P = poly[i], Q = poly[(i + 1) % poly.length];
        const dp = -(P[0] - ax) * uy + (P[1] - ay) * ux, dq = -(Q[0] - ax) * uy + (Q[1] - ay) * ux;
        if ((dp > 0) === (dq > 0)) continue;
        const k = dp / (dp - dq), x = P[0] + (Q[0] - P[0]) * k, y = P[1] + (Q[1] - P[1]) * k, z = P[2] + (Q[2] - P[2]) * k;
        pts.push([(x - ax) * ux + (y - ay) * uy, -z]);
      }
      return pts.length >= 2 ? [{ id: p.id, a: pts[0], b: pts[1], dip: p.dip_deg }] : [];
    });
  }, [section, recon]);

  if (!section) return null;
  const W = 760, H = 300, m = { l: 48, r: 14, t: 16, b: 34 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const L = data?.length ?? 1, D = data?.maxDepth ?? 60;
  const sx = (d: number) => m.l + (d / L) * pw, sy = (z: number) => m.t + (z / D) * ph;
  // W−m.l−m.r = 698 and H−m.t−m.b = 250 match the raster event layer
  const segs = data && data.tau ? contour(data.img, data.NW, data.NH, data.tau) : [];
  const vexag = (pw / L) / (ph / D);
  const [alon, alat] = toLonLat(...section.a), [blon, blat] = toLonLat(...section.b);

  const saveSvg = () => {
    if (!svgRef.current) return;
    const meta = `<!-- ${JSON.stringify({ ...exportMetadata(), section: { a_lonlat: [alon, alat], b_lonlat: [blon, blat], width_km: section.width } }).replace(/--/g, "- -")} -->`;
    download("cross-section.svg", meta + new XMLSerializer().serializeToString(svgRef.current), "image/svg+xml");
  };
  const savePng = () => {
    if (!svgRef.current) return;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas"); cv.width = W * 2; cv.height = H * 2;
      const ctx = cv.getContext("2d")!; ctx.fillStyle = "#05080f"; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
      cv.toBlob((b) => b && download("cross-section.png", b, "image/png"));
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svgRef.current));
  };

  return (
    <div className="pointer-events-auto rounded-xl border border-line bg-panel/95 p-3 shadow-2xl backdrop-blur" data-testid="section-chart">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div><span className="font-semibold">{t("crossSection")}</span>
          <span className="num ml-2 text-muted">{alat.toFixed(2)}°N {alon.toFixed(2)}°E → {blat.toFixed(2)}°N {blon.toFixed(2)}°E · {fmtNum(L, lang)} km · ±{section.width / 2} km · {data ? `${fmtNum(data.dist.length, lang)} ${t("events")}` : "…"}</span></div>
        <div className="flex gap-1.5">
          <Button onClick={saveSvg}>{t("exportSvg")}</Button><Button onClick={savePng}>{t("exportSectionPng")}</Button>
          <Button onClick={() => useAtlas.getState().set({ section: null })}>{t("close")}</Button>
        </div>
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full" xmlns="http://www.w3.org/2000/svg" style={{ background: "#070b14", maxHeight: "34vh" }}>
        <rect x={m.l} y={m.t} width={pw} height={ph} fill="#0a1120" />
        {href && <image href={href} x={m.l} y={m.t} width={pw} height={ph} preserveAspectRatio="none" />}
        {segs.map((s, i) => <line key={i} x1={m.l + (s[0] + 0.5) / data!.NW * pw} y1={m.t + (s[1] + 0.5) / data!.NH * ph}
          x2={m.l + (s[2] + 0.5) / data!.NW * pw} y2={m.t + (s[3] + 0.5) / data!.NH * ph} stroke="#ffd36b" strokeWidth={1.2} />)}
        {evHref && <image href={evHref} x={m.l} y={m.t} width={pw} height={ph} preserveAspectRatio="none" />}
        {planeLines.map((p) => (
          <g key={p.id}>
            <line x1={sx(p.a[0])} y1={sy(p.a[1])} x2={sx(p.b[0])} y2={sy(p.b[1])} stroke="#c9d4ff" strokeWidth={1.6} strokeDasharray="5 3" />
            <text x={sx((p.a[0] + p.b[0]) / 2) + 4} y={sy((p.a[1] + p.b[1]) / 2)} fontSize={10} fill="#c9d4ff">{p.id} · {Math.round(p.dip)}°</text>
          </g>
        ))}
        {[0, 10, 20, 30, 40, 50, 60].map((z) => (
          <g key={z}><line x1={m.l - 4} x2={m.l + pw} y1={sy(z)} y2={sy(z)} stroke="#1d2a40" strokeWidth={0.6} />
            <text x={m.l - 7} y={sy(z) + 3} fontSize={10} fill="#8091ab" textAnchor="end">{z}</text></g>
        ))}
        {Array.from({ length: 6 }, (_, i) => (i * L) / 5).map((d) => (
          <text key={d} x={sx(d)} y={H - m.b + 14} fontSize={10} fill="#8091ab" textAnchor="middle">{fmtNum(d, lang)}</text>
        ))}
        <text x={m.l + pw / 2} y={H - 4} fontSize={10.5} fill="#b9c6da" textAnchor="middle">{t("distanceKm")} · {lang === "tr" ? "düşey abartma" : "vertical exaggeration"} ×{vexag.toFixed(1)}</text>
        <text x={12} y={m.t + ph / 2} fontSize={10.5} fill="#b9c6da" textAnchor="middle" transform={`rotate(-90 12 ${m.t + ph / 2})`}>{t("depthKm")}</text>
        <text x={m.l + 6} y={m.t + 12} fontSize={10} fill="#8091ab">{data?.fromField ? (lang === "tr" ? "renk: 3B KDE yoğunluğu · sarı çizgi: ρ = τ kesişimi" : "colour: 3D KDE density · yellow: ρ = τ intersection")
          : (lang === "tr" ? "renk: kesit düzleminde 2B KDE" : "colour: 2D KDE in section plane")} · {lang === "tr" ? "halka: sabit derinlik" : "rings: fixed depth"}</text>
      </svg>
    </div>
  );
}
