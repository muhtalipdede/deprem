"use client";
import { useState } from "react";
import { API_BASE, buildServerRequest } from "@/lib/data";
import { fmtNum, useT } from "@/lib/i18n";
import { useAtlas } from "@/lib/store";
import { Button, Stat } from "./ui";

export function CatalogQuality() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const sum = useAtlas((s) => s.manifest?.summary);
  if (!sum) return null;
  const years: { year: number; n: number; mc: number; fixed_depth_fraction: number }[] = sum.by_year ?? [];
  const maxN = Math.max(1, ...years.map((y) => y.n));
  const W = 260, H = 70, bw = W / Math.max(years.length, 1);
  const spikes = Object.entries(sum.depth_quality ?? {}).flatMap(([src, q]: [string, any]) =>
    (q.spikes ?? []).filter((sp: any) => sp.count > 300).map((sp: any) => ({ src, ...sp })));
  return (
    <div className="space-y-2" data-testid="catalog-quality">
      <Stat label={t("completeness")} value={fmtNum(sum.completeness?.mc, lang, 1)} tone="measured" />
      <Stat label={t("bValue")} value={`${fmtNum(sum.completeness?.b, lang, 2)} ± ${fmtNum(sum.completeness?.b_sigma, lang, 2)}`} tone="inferred" />
      <div>
        <div className="mb-1 text-[11px] text-muted">{lang === "tr" ? "Yıllık olay sayısı (çubuk), Mc (çizgi), sabit derinlik payı (gölge)" : "Events per year (bars), Mc (line), fixed-depth share (shade)"}</div>
        <svg viewBox={`0 0 ${W} ${H + 14}`} className="w-full">
          {years.map((y, i) => (
            <g key={y.year}>
              <rect x={i * bw + 1} y={H - (y.n / maxN) * H} width={bw - 2} height={(y.n / maxN) * H} fill="#2b3d5c" />
              <rect x={i * bw + 1} y={H - (y.n / maxN) * H * y.fixed_depth_fraction} width={bw - 2} height={(y.n / maxN) * H * y.fixed_depth_fraction} fill="#7a4bc4" opacity={0.55} />
              {i % 2 === 0 && <text x={i * bw + bw / 2} y={H + 11} fontSize={8} fill="#8091ab" textAnchor="middle">{String(y.year).slice(2)}</text>}
            </g>
          ))}
          <polyline fill="none" stroke="#f6a93b" strokeWidth={1.4}
            points={years.map((y, i) => `${i * bw + bw / 2},${H - ((y.mc ?? 0) / 4) * H}`).join(" ")} />
        </svg>
      </div>
      {spikes.length > 0 && (
        <div className="rounded-md border border-line/80 bg-abyss/50 p-2 text-[11px] leading-snug text-muted">
          <div className="mb-1 text-ink/85">{lang === "tr" ? "Tespit edilen sabit derinlik yığılmaları" : "Detected fixed-depth spikes"}</div>
          {spikes.slice(0, 5).map((sp: any) => (
            <div key={sp.src + sp.depth_km} className="num">{sp.src}: {sp.depth_km} km · {fmtNum(sp.count, lang)} {t("events")} · ×{sp.excess_ratio}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Sensitivity() {
  const t = useT();
  const [rows, setRows] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    const s = useAtlas.getState();
    setBusy(true);
    try {
      const body = buildServerRequest(s.params, s.filters, s.customBbox ? null : s.region, s.customBbox);
      const r = await fetch(`${API_BASE}/api/validation/sensitivity`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
      setRows((await r.json()).rows);
    } finally { setBusy(false); }
  };
  const bws = rows ? [...new Set(rows.map((r) => r.bandwidth_h_km))] : [];
  const fr = rows ? [...new Set(rows.map((r) => r.enclosed_fraction))] : [];
  return (
    <div className="space-y-2">
      <Button onClick={run} disabled={busy} className="w-full">{busy ? t("computing") : t("runSensitivity")}</Button>
      {rows && (
        <table className="num w-full text-[10.5px]">
          <thead><tr><th className="text-left text-muted">σh \ f</th>{fr.map((f) => <th key={f} className="text-muted">{Math.round(f * 100)}%</th>)}</tr></thead>
          <tbody>{bws.map((b) => (
            <tr key={b}><td className="text-muted">{b} km</td>{fr.map((f) => {
              const r = rows.find((x) => x.bandwidth_h_km === b && x.enclosed_fraction === f);
              return <td key={f} className="text-center" title={`${t("largestShare")}: ${Math.round(r.largest_structure_event_share * 100)}%`}
                style={{ color: r.largest_structure_event_share > 0.6 ? "#ff7a1a" : "#d7e0ee" }}>{r.n_structures}</td>;
            })}</tr>))}</tbody>
        </table>
      )}
    </div>
  );
}
