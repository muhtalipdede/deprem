"use client";
import { cancelRecon, recompute, recomputePreview, rethreshold, selectRegion } from "@/lib/controller";
import { catalogExportUrl, exportUrl } from "@/lib/data";
import * as X from "@/lib/exporters";
import { fmtNum, useT } from "@/lib/i18n";
import { useAtlas, type LayerKey } from "@/lib/store";
import { Button, RangePair, Section, Segmented, Select, Slider, Toggle } from "./ui";
import { CatalogQuality, Sensitivity } from "./Validation";

const LAYER_SWATCH: Partial<Record<LayerKey, string>> = { live: "#ff4d5e", volumes: "#f6a93b", tubes: "#ff7a1a", planes: "#c9d4ff", faults: "#3fd3e6", faultSurfaces: "#4fd8ff", plates: "#b7a6ff", gaps: "#ff9a3c", points: "#ffd36b", terrain: "#5d6f8c" };

export default function ControlPanel() {
  const t = useT();
  const s = useAtlas();
  const { params: p, filters: f, lang } = s;
  const api = s.mode === "api";
  const busy = s.reconStatus.state === "running";
  const regions = s.manifest?.regions ?? {};
  const srcNames = Object.keys(s.manifest?.summary?.sources ?? {});
  const commitFilters = () => { if (s.recon?.origin !== "precomputed" || api) recompute(); };

  return (
    <div className="scroll-thin h-full overflow-y-auto pb-24" data-testid="control-panel">
      <Section title={t("regions")}>
        <div className="grid grid-cols-2 gap-1.5">
          {Object.entries(regions).map(([k, r]: [string, any]) => (
            <button key={k} type="button" onClick={() => selectRegion(k)} data-testid={`region-${k}`}
              className={`rounded-md border px-2 py-1.5 text-left text-[11.5px] leading-tight transition ${s.region === k ? "border-amber/70 bg-amber/10 text-amber" : "border-line text-ink/80 hover:border-amber/40"}`}>
              {r.name[lang]}
            </button>
          ))}
        </div>
        <Button onClick={() => s.set({ tool: s.tool === "bbox" ? "none" : "bbox", toolPts: [] })} className="w-full" testId="custom-bbox">
          {s.tool === "bbox" ? t("customBoxHint") : t("customBox")}
        </Button>
        {s.customBbox && <p className="num text-[11px] text-muted">{s.customBbox.map((v) => v.toFixed(2)).join(", ")}</p>}
      </Section>

      <Section title={t("layers")} testId="section-layers">
        {(["live", "volumes", "points", "faults", "gaps", "plates", "faultSurfaces", "terrain"] as LayerKey[]).map((k) => (
          <Toggle key={k} label={t(k)} checked={s.layers[k]} onChange={(v) => s.setLayer(k, v)} swatch={LAYER_SWATCH[k]} testId={`layer-${k}`} />
        ))}
        <details className="group text-[12px]">
          <summary className="cursor-pointer list-none text-[11px] text-muted hover:text-ink">
            <span className="mr-1 inline-block transition-transform group-open:rotate-90">▸</span>{lang === "tr" ? "Daha fazla katman" : "More layers"}</summary>
          <div className="mt-2 space-y-1">
            {(["tubes", "planes", "boundaries", "labels", "depthGrid"] as LayerKey[]).map((k) => (
              <Toggle key={k} label={t(k)} checked={s.layers[k]} onChange={(v) => s.setLayer(k, v)} swatch={LAYER_SWATCH[k]} testId={`layer-${k}`} />
            ))}
          </div>
        </details>
      </Section>

      <Section title={t("display")} defaultOpen={false} testId="section-display">
        <div>
          <div className="mb-1 flex justify-between text-[12px]"><span>{t("exaggeration")}</span><span className="num text-amber">×{s.exaggeration}</span></div>
          <Segmented value={s.exaggeration} onChange={(v) => s.set({ exaggeration: v })} testId="exaggeration"
            options={[1, 2, 5, 10, 20].map((v) => ({ value: v, label: `${v}×` }))} />
        </div>
        <Slider label={t("meshOpacity")} value={s.meshOpacity} min={0.1} max={1} step={0.02} format={(v) => `${Math.round(v * 100)} %`} onChange={(v) => s.set({ meshOpacity: v })} />
        <Slider label={t("terrainOpacity")} value={s.terrainOpacity} min={0} max={1} step={0.02} format={(v) => `${Math.round(v * 100)} %`} onChange={(v) => s.set({ terrainOpacity: v })} />
        <Slider label={t("tubeRadius")} value={s.tubeRadius} min={0.25} max={3} step={0.05} format={(v) => `×${v.toFixed(2)}`} onChange={(v) => s.set({ tubeRadius: v })} />
        <Slider label={t("clusterVisibility")} value={s.minVisibleEvents} min={0} max={1000} step={5} format={(v) => `≥ ${v} ${t("events")}`} onChange={(v) => s.set({ minVisibleEvents: v })} />
        <div>
          <div className="mb-1 text-[12px]">{t("colorBy")}</div>
          <Segmented value={s.colorBy} onChange={(v) => s.set({ colorBy: v })} options={[
            { value: "depth", label: t("colorDepth") }, { value: "support", label: t("colorSupport") }, { value: "stability", label: t("colorStability") }]} />
        </div>
      </Section>

      <Section title={t("data")} defaultOpen={false} testId="section-data">
        <div className="grid grid-cols-2 gap-2 text-[12px]">
          <label>{t("startDate")}<input type="date" value={f.start} onChange={(e) => s.setFilters({ start: e.target.value })} onBlur={commitFilters}
            className="mt-1 w-full rounded-md border border-line bg-abyss/70 px-1.5 py-1 text-[12px]" /></label>
          <label>{t("endDate")}<input type="date" value={f.end} onChange={(e) => s.setFilters({ end: e.target.value })} onBlur={commitFilters}
            className="mt-1 w-full rounded-md border border-line bg-abyss/70 px-1.5 py-1 text-[12px]" /></label>
        </div>
        <RangePair label={t("magnitude")} lo={f.minMag} hi={f.maxMag} min={0} max={8} step={0.1} format={(v) => v.toFixed(1)}
          onChange={(a, b) => s.setFilters({ minMag: a, maxMag: b >= 8 ? 10 : b })} onCommit={commitFilters} />
        <RangePair label={t("depthKm")} lo={f.minDepth} hi={Math.min(f.maxDepth, 200)} min={0} max={200} step={1}
          onChange={(a, b) => s.setFilters({ minDepth: a, maxDepth: b })} onCommit={commitFilters} />
        {srcNames.length > 0 && (
          <div className="text-[12px]">
            <span className="text-ink/85">{t("source")}</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {srcNames.map((n) => {
                const on = !f.sources.length || f.sources.includes(n);
                return (
                  <button key={n} type="button" disabled={!api} title={!api ? t("needsServer") : undefined}
                    onClick={() => s.setFilters({ sources: on ? srcNames.filter((x) => x !== n && (!f.sources.length || f.sources.includes(x))) : [...f.sources, n] })}
                    className={`rounded border px-1.5 py-0.5 text-[11px] ${on ? "border-amber/50 text-amber" : "border-line text-muted"}`}>
                    {n} <span className="num text-muted">{fmtNum(s.manifest.summary.sources[n].n, lang)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <Toggle label={t("excludeFixed")} checked={f.hideFixed} onChange={(v) => s.setFilters({ hideFixed: v })} />
      </Section>

      <Section title={t("reconstruction")} defaultOpen={false} testId="section-recon" badge={<span className="rounded bg-panel-2 px-1.5 py-px text-[9px] normal-case tracking-normal text-amber">
        {s.recon?.origin === "server" ? t("server") : s.recon?.origin === "preview" ? t("preview") : t("precomputed")}</span>}>
        <div className="space-y-1">
          <Toggle label={t("algIso")} checked={p.iso} onChange={(v) => s.setParams({ iso: v })} swatch="#f6a93b" />
          <Toggle label={t("algTubes")} checked={s.layers.tubes} onChange={(v) => s.setLayer("tubes", v)} swatch="#ff7a1a" testId="toggle-tubes" />
          <Toggle label={t("algPlanes")} checked={s.layers.planes} onChange={(v) => s.setLayer("planes", v)} swatch="#c9d4ff" />
        </div>
        <Slider label={t("threshold")} value={p.threshold} min={0.2} max={0.95} step={0.05} format={(v) => `${Math.round(v * 100)} %`}
          onChange={(v) => s.setParams({ threshold: v })} onCommit={() => (api && s.recon?.origin === "server" ? recompute() : rethreshold())} testId="threshold"
          hint="τ is chosen so that this fraction of events lies inside the surface ρ = τ" />
        <Slider label={t("bandwidthH")} value={p.bandwidthH} min={2} max={40} step={1} format={(v) => `${v} km`} onChange={(v) => s.setParams({ bandwidthH: v })} />
        <Slider label={t("bandwidthV")} value={p.bandwidthV} min={1} max={40} step={1} format={(v) => `${v} km`} onChange={(v) => s.setParams({ bandwidthV: v })} />
        <Segmented value={p.kernel} onChange={(v) => s.setParams({ kernel: v })} options={[
          { value: "isotropic", label: t("isotropic") }, { value: "anisotropic", label: t("anisotropic") }, ...(api ? [{ value: "adaptive" as const, label: t("adaptive") }] : [])]} />
        <div className="grid grid-cols-2 gap-2">
          <Select label={t("weighting")} value={p.weighting} onChange={(v) => s.setParams({ weighting: v })}
            options={[{ value: "uniform", label: t("uniform") }, { value: "magnitude", label: t("magWeight") }, { value: "temporal", label: t("timeWeight") }]} />
          <Select label={t("fixedDepth")} value={p.fixedDepthMode} onChange={(v) => s.setParams({ fixedDepthMode: v })}
            options={[{ value: "inflate", label: t("fdInflate") }, { value: "exclude", label: t("fdExclude") }, { value: "include", label: t("fdInclude") }]} />
        </div>
        <Slider label={t("resolution")} value={p.resolution} min={1} max={10} step={0.5} format={(v) => `${v} km`} onChange={(v) => s.setParams({ resolution: v })} />
        <Slider label={t("smoothing")} value={p.smoothing} min={0} max={20} step={1} onChange={(v) => s.setParams({ smoothing: v })} />
        <Slider label={t("minEvents")} value={p.minEvents} min={3} max={200} step={1} onChange={(v) => s.setParams({ minEvents: v })} />
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1" onClick={() => recompute()} disabled={busy} testId="recompute">{busy ? t("computing") : t("apply")}</Button>
          {api && <Button onClick={() => recomputePreview()} disabled={busy} title={t("preview")}>{t("preview")}</Button>}
          {busy && <Button onClick={cancelRecon}>{t("cancel")}</Button>}
        </div>
        {busy && <div className="h-1 overflow-hidden rounded bg-line"><div className="h-full bg-amber transition-all" style={{ width: `${Math.max(5, s.reconStatus.progress * 100)}%` }} /></div>}
        {s.reconStatus.state === "error" && <p className="text-[11px] text-red-400">{s.reconStatus.error}</p>}
        {!api && <p className="text-[11px] leading-snug text-muted">{lang === "tr"
          ? "Statik mod: tüp ve düzlemler önceden hesaplanmıştır; yeniden hesaplama yalnızca KDE izoyüzeyini tarayıcıda üretir. Uyarlamalı çekirdek ve bootstrap için sunucuyu çalıştırın."
          : "Static mode: tubes and planes are precomputed; recomputing regenerates the KDE isosurface in the browser only. Run the API server for adaptive kernels and bootstrap."}</p>}
      </Section>

      <Section title={t("crossSection")} defaultOpen={false}>
        <Button className="w-full" onClick={() => s.set({ tool: s.tool === "section" ? "none" : "section", toolPts: [] })} testId="draw-section">
          {s.tool === "section" ? t("sectionHint") : t("drawSection")}
        </Button>
        {s.section && (<>
          <Slider label={t("sectionWidth")} value={s.section.width} min={2} max={100} step={1} format={(v) => `${v} km`}
            onChange={(v) => s.set({ section: { ...s.section!, width: v } })} />
          <Toggle label={t("clipScene")} checked={s.section.clip} onChange={(v) => s.set({ section: { ...s.section!, clip: v } })} />
          <Button onClick={() => s.set({ section: null })}>{t("close")}</Button>
        </>)}
      </Section>

      <Section title={t("export")} defaultOpen={false}>
        <div className="grid grid-cols-2 gap-1.5">
          {api ? (<>
            <a className="rounded-md border border-line px-2 py-1.5 text-[12px] hover:border-amber/50" href={catalogExportUrl("csv", f, s.customBbox ?? regions[s.region]?.bbox)}>{t("exportCsv")}</a>
            <a className="rounded-md border border-line px-2 py-1.5 text-[12px] hover:border-amber/50" href={catalogExportUrl("geojson", f, s.customBbox ?? regions[s.region]?.bbox)}>{t("exportGeojson")}</a>
          </>) : (<>
            <Button onClick={() => s.points && X.exportPointsCSV(s.points)}>{t("exportCsv")}</Button>
            <Button onClick={() => s.points && X.exportPointsGeoJSON(s.points)}>{t("exportGeojson")}</Button>
          </>)}
          {s.recon?.serverKey ? (["glb", "obj", "vtk", "vti", "npz", "json"] as const).map((fmt) => (
            <a key={fmt} className="rounded-md border border-line px-2 py-1.5 text-[12px] hover:border-amber/50" href={exportUrl(s.recon!.serverKey!, fmt)}>
              {{ glb: t("exportGlb"), obj: t("exportObj"), vtk: t("exportVtk"), vti: t("exportVti"), npz: t("exportNpz"), json: t("exportParams") }[fmt]}</a>
          )) : (<>
            <Button onClick={() => s.recon && X.exportGLB(s.recon.meshes)}>{t("exportGlb")}</Button>
            <Button onClick={() => s.recon && X.exportOBJ(s.recon.meshes)}>{t("exportObj")}</Button>
            <Button onClick={() => s.recon && X.exportVTK(s.recon.meshes)}>{t("exportVtk")}</Button>
            <Button onClick={() => X.exportVTI()} disabled={!s.recon?.density}>{t("exportVti")}</Button>
            <Button onClick={() => X.exportNPY()} disabled={!s.recon?.density}>{t("exportNpz")}</Button>
            <Button onClick={() => X.exportParams()}>{t("exportParams")}</Button>
          </>)}
          <Button onClick={() => X.screenshot(2)} testId="screenshot">{t("exportPng")}</Button>
        </div>
      </Section>

      <Section title={t("validation")} defaultOpen={false}>
        <CatalogQuality />
        {api && <Sensitivity />}
      </Section>
    </div>
  );
}
