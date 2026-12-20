"use client";
// One-year probabilistic forecast panel: region totals, top regions with 90% ranges, the alternative
// fault-based model, and the pseudo-prospective test that picked the model. Probabilities, not predictions.
import { useEffect } from "react";
import { useAtlas } from "@/lib/store";
import { loadForecast, pct, useForecast } from "@/lib/forecast";
import { closeStory, useStory } from "@/lib/story";
import { usePatterns } from "@/lib/patterns";
import { FC_HI, FC_LO } from "../scene/Forecast";

const L = (lang: "tr" | "en", tr: string, en: string) => (lang === "tr" ? tr : en);
const MODEL_NAME: Record<string, [string, string]> = {
  uniform: ["Düzgün (her yer eşit)", "Uniform"],
  seismicity: ["Yumuşatılmış sismisite", "Smoothed seismicity"],
  faults: ["Fay kayma hızı", "Fault slip rate"],
  hybrid: ["Sismisite + fay", "Seismicity + faults"],
  seismicity_etas: ["Sismisite + artçı (ETAS)", "Seismicity + aftershocks (ETAS)"],
  hybrid_etas: ["Sismisite + fay + artçı", "Seismicity + faults + aftershocks"],
  hybrid_etas_deficit: ["… + kayma açığı", "… + slip deficit"],
};

function TestChart({ ig, best, lang }: { ig: Record<string, number>; best: string; lang: "tr" | "en" }) {
  const items = Object.entries(ig).filter(([k]) => k !== "uniform").sort((a, b) => b[1] - a[1]);
  const lo = Math.min(0, ...items.map((i) => i[1])), hi = Math.max(...items.map((i) => i[1]));
  const W = 420, x = (v: number) => 170 + ((v - lo) / (hi - lo || 1)) * 200, z = x(0);
  return (
    <svg viewBox={`0 0 ${W} ${items.length * 17 + 14}`} className="h-auto w-full max-w-[520px]" role="img">
      <line x1={z} x2={z} y1={0} y2={items.length * 17} stroke="#3a4660" />
      {items.map(([k, v], i) => (
        <g key={k}>
          <text x={0} y={i * 17 + 11} className={`text-[9px] ${k === best ? "fill-[#ffd9a0]" : "fill-[#b9c3d6]"}`}>{L(lang, MODEL_NAME[k]?.[0] ?? k, MODEL_NAME[k]?.[1] ?? k)}</text>
          <rect x={Math.min(z, x(v))} y={i * 17 + 2} width={Math.max(Math.abs(x(v) - z), 1.5)} height={11} rx={2} fill={k === best ? "#ffb547" : "#8a95a8"}>
            <title>{`${k}: ${v}`}</title></rect>
          <text x={Math.max(z, x(v)) + 3} y={i * 17 + 11} className="fill-[#e6ecf7] text-[8.5px]">{v.toFixed(2)}</text>
        </g>
      ))}
      <text x={z} y={items.length * 17 + 11} textAnchor="middle" className="fill-[#7f8aa0] text-[8px]">{L(lang, "0 = düzgün model kadar", "0 = as good as uniform")}</text>
    </svg>
  );
}

export default function ForecastPanel() {
  const lang = useAtlas((s) => s.lang);
  const { open, data, set } = useForecast();
  useEffect(() => { if (open) loadForecast().catch((e) => console.error("forecast", e)); }, [open]);
  if (!open) return null;
  const show = (model: "best" | "fault") => {
    if (useStory.getState().active) closeStory();
    usePatterns.getState().set({ showNaf: false });
    set({ open: false, show: true, model });
    useAtlas.getState().set({ layers: { ...useAtlas.getState().layers, volumes: false, gaps: false } as any });
  };
  const t6 = data?.totals["6.0"], t7 = data?.totals["7.0"];
  const test = data?.test;
  const top = data?.regions.filter((r: any) => !r.reference) ?? [];
  const refs = data?.regions.filter((r: any) => r.reference) ?? [];
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-start justify-center overflow-y-auto bg-abyss/75 p-3 pt-16 backdrop-blur-sm md:p-8 md:pt-20"
      onClick={() => set({ open: false })} data-testid="forecast-panel">
      <div className="w-full max-w-[1100px]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold text-ink">{L(lang, "2027 için 1 yıllık deprem olasılıkları", "One-year earthquake probabilities for 2027")}</h2>
            <p className="max-w-[780px] text-[12.5px] text-muted">{L(lang,
              "Bu bir tahmin (kehanet) değil, olasılıktır: 1 Ocak – 31 Aralık 2027 arasında bir bölgede en az bir deprem olma ihtimali. Hiçbir yöntem bir sonraki büyük depremin tam yerini ve zamanını söyleyemez. Model, geçmiş yıllar üzerinde yalnızca o yıldan önceki veriler kullanılarak test edilip seçildi.",
              "These are probabilities, not predictions: the chance of at least one earthquake in a region between 1 January and 31 December 2027. No method can tell the exact place and time of the next large earthquake. The model was chosen by testing it on past years using only data available before each year.")}</p>
          </div>
          <button type="button" className="rounded-md border border-line px-2 py-1 text-[12px] text-muted hover:text-ink" onClick={() => set({ open: false })} data-testid="forecast-close">✕</button>
        </div>
        {!data && <p className="text-[12px] text-muted">…</p>}
        {data && (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
            <div className="flex flex-col gap-2 rounded-xl border border-amber/40 bg-panel/92 p-3 lg:col-span-1" data-testid="forecast-totals">
              <div className="text-[11px] uppercase tracking-[.12em] text-muted">{L(lang, "Türkiye ve çevresi, 2027", "Türkiye and surroundings, 2027")}</div>
              <div className="flex items-baseline justify-between"><span className="text-[13px] text-ink">{L(lang, "En az bir M≥6", "At least one M≥6")}</span>
                <span className="num text-[26px] font-semibold text-amber">{pct(t6.p_region, lang, 0)}</span></div>
              <div className="num -mt-1 text-right text-[11px] text-muted">{L(lang, "%90 aralık", "90% range")} {pct(t6.p_region_90[0], lang, 0)}–{pct(t6.p_region_90[1], lang, 0)}</div>
              <div className="flex items-baseline justify-between"><span className="text-[13px] text-ink">{L(lang, "En az bir M≥7", "At least one M≥7")}</span>
                <span className="num text-[26px] font-semibold text-[#ff8a5c]">{pct(t7.p_region, lang, 0)}</span></div>
              <div className="num -mt-1 text-right text-[11px] text-muted">{L(lang, "%90 aralık", "90% range")} {pct(t7.p_region_90[0], lang, 0)}–{pct(t7.p_region_90[1], lang, 0)}</div>
              <p className="text-[10.5px] leading-snug text-muted">{L(lang,
                `Toplam oran USGS 1900–2026 kaydından (artçılar ayıklanmış ${t6.n_usgs_declustered} adet M≥6 ve ${t7.n_usgs_declustered} adet M≥7). Kutu: 35,8–42,2°K, 26–45°D; komşu ülkelerin sınır bölgelerini de içerir.`,
                `Totals from the USGS 1900–2026 record (${t6.n_usgs_declustered} M≥6 and ${t7.n_usgs_declustered} M≥7, aftershocks removed). Box: 35.8–42.2°N, 26–45°E, including border areas of neighbouring countries.`)}</p>
              <div className="mt-1 flex gap-2">
                <button type="button" onClick={() => show("best")} data-testid="forecast-show" className="rounded-md border border-amber/50 px-2 py-0.5 text-[11px] text-amber hover:bg-amber/10">{L(lang, "◉ Haritada göster", "◉ Show on map")}</button>
                <button type="button" onClick={() => show("fault")} data-testid="forecast-show-fault" className="rounded-md border border-line px-2 py-0.5 text-[11px] text-muted hover:text-ink">{L(lang, "Fay modeli", "Fault model")}</button>
              </div>
            </div>
            <div className="rounded-xl border border-line/80 bg-panel/92 p-3 lg:col-span-2" data-testid="forecast-regions">
              <div className="mb-1.5 text-[11px] uppercase tracking-[.12em] text-muted">{L(lang, "En yüksek olasılıklı bölgeler (75 km yarıçap, 2027)", "Highest-probability regions (75 km radius, 2027)")}</div>
              <table className="num w-full text-[11.5px]">
                <thead><tr className="text-left text-[10px] text-muted">
                  <th className="py-0.5 font-normal">{L(lang, "Bölge (en yakın yer)", "Region (nearest place)")}</th>
                  <th className="font-normal">M≥6</th><th className="font-normal">{L(lang, "%90 aralık", "90%")}</th><th className="font-normal">M≥7</th>
                  <th className="font-normal" title={L(lang, "Fay kayma hızı × kayma açığı modeli; testte geride kaldı", "Fault slip-rate × deficit model; lost in the test")}>{L(lang, "Fay modeli M≥6", "Fault model M≥6")}</th>
                </tr></thead>
                <tbody>
                  {top.map((r: any, i: number) => (
                    <tr key={i} className="border-t border-line/40">
                      <td className="py-0.5 text-ink">{i + 1}. {r.near} <span className="text-muted">({r.lat.toFixed(1)}°K {r.lon.toFixed(1)}°D)</span></td>
                      <td className="text-amber">{pct(r.m6.p, lang)}</td>
                      <td className="text-muted">{pct(r.m6.p_90[0], lang)}–{pct(r.m6.p_90[1], lang)}</td>
                      <td className="text-[#ff8a5c]">{pct(r.m7.p, lang, 2)}</td>
                      <td className="text-muted">{pct(r.fault_model["6.0"], lang)}</td>
                    </tr>))}
                  <tr><td colSpan={5} className="pt-2 text-[10px] uppercase tracking-[.1em] text-muted">{L(lang, "Karşılaştırma için", "For comparison")}</td></tr>
                  {refs.map((r: any, i: number) => (
                    <tr key={`r${i}`} className="border-t border-line/40">
                      <td className="py-0.5 text-ink">{r.near}</td>
                      <td className="text-amber">{pct(r.m6.p, lang)}</td><td className="text-muted">–</td>
                      <td className="text-[#ff8a5c]">{pct(r.m7.p, lang, 2)}</td>
                      <td className="text-muted">{pct(r.fault_model["6.0"], lang)} · M7 {pct(r.fault_model["7.0"], lang, 2)}</td>
                    </tr>))}
                </tbody>
              </table>
              <p className="mt-2 text-[10.5px] leading-snug text-muted">{L(lang,
                "Yer adı, bölge merkezine en yakın kasaba (GeoNames) ve en yakın il merkezidir; \"~40 km GD\" merkezin o kasabanın 40 km güneydoğusunda (çoğu zaman denizde) olduğunu gösterir. İlk 10 bölgeyle çakışan karşılaştırma bölgeleri, aynı yer için iki farklı sayı görünmesin diye listelenmez. Tek bir 75 km'lik bölgede yıllık olasılıklar küçüktür (birkaç yüzde); bu, bölgenin \"güvenli\" olduğu anlamına gelmez. Olasılık geniş bir alana yayılır, en yüksek 10 bölge toplam beklentinin yalnızca bir kısmını taşır. İki model en çok Marmara'da ayrışıyor: küçük depremlere dayalı model Marmara'yı düşük, fay ve kayma açığı modeli ise en yüksek bölgelerden biri olarak görüyor. Büyük (M≥7) depremler için bu ayrımı test edecek kadar veri yok.",
                "Names are the nearest town to the region centre (GeoNames) and the nearest province centre; \"~40 km SE\" means the centre lies 40 km south-east of that town (often at sea). Comparison regions overlapping a top-10 circle are omitted so the same place never shows two numbers. Annual probabilities in a single 75 km region are small (a few percent); that does not make it \"safe\". Probability is spread widely, and the top 10 regions carry only part of the total. The models differ most in Marmara: the small-event model rates it low, the fault + slip-deficit model among the highest. There are not enough large (M≥7) events to test which is right for them.")}</p>
            </div>
            <div className="rounded-xl border border-line/80 bg-panel/92 p-3 lg:col-span-2" data-testid="forecast-test">
              <div className="mb-1.5 text-[11px] uppercase tracking-[.12em] text-muted">{L(lang,
                `Geriye dönük test: ${test.years[0]}–${test.years[1]}, her yıl yalnızca önceki veriyle, M≥${test.target_m} depremler`,
                `Pseudo-prospective test: ${test.years[0]}–${test.years[1]}, each year using only earlier data, M≥${test.target_m} events`)}</div>
              <TestChart ig={test.info_gain_declustered_vs_uniform} best={data.best_model} lang={lang} />
              <p className="mt-1.5 text-[10.5px] leading-snug text-muted">{L(lang,
                `Olay başına bilgi kazancı (log-olabilirlik, düzgün modele göre; ${test.n_target_declustered} bağımsız deprem, tüm olaylarla ${test.n_target_events}). En iyisi yumuşatılmış sismisite: küçük depremlerin sık olduğu yerler, sonraki yılların M≥5'lerini en iyi açıklıyor. Fay kayma hızı, artçı kümelenmesi (genel Reasenberg–Jones parametreleriyle) ve kayma açığı eklemek beceriyi artırmadı; bu yüzden haritada kullanılmadılar. Yıllık sayılar Poisson'dan daha değişken (büyük diziler yüzünden): N-testi yılların yalnızca ~%${Math.round(test.n_test_pass_share[data.best_model] * 100)}'inde geçiyor.`,
                `Information gain per event (log-likelihood vs uniform; ${test.n_target_declustered} independent events, ${test.n_target_events} with all events). Smoothed seismicity wins: where small events are frequent best explains the next years' M≥5s. Adding fault slip rates, aftershock clustering (generic Reasenberg–Jones parameters) or slip deficit did not add skill, so they are not used on the map. Annual counts vary more than Poisson (big sequences): the N-test passes in only ~${Math.round(test.n_test_pass_share[data.best_model] * 100)}% of years.`)}</p>
            </div>
            <div className="rounded-xl border border-line/80 bg-panel/92 p-3 text-[10.5px] leading-snug text-muted">
              <div className="mb-1 text-[11px] uppercase tracking-[.12em]">{L(lang, "Nasıl okunmalı", "How to read it")}</div>
              <p>{L(lang,
                "M≥7 olasılıkları M≥6 deseniyle aynı mekânsal dağılımı varsayar; büyük depremler büyük faylarda yoğunlaşabilir. Marmara için yayımlanmış zamana bağlı modeller (ör. Parsons vd. 2000: İstanbul'da güçlü sarsıntı için 30 yılda %62±15, 10 yılda %32±12) buradaki zamandan bağımsız tahminden yüksektir; bu model son büyük depremden geçen süreyi kullanmaz.",
                "M≥7 probabilities assume the same spatial pattern as M≥6; large events may concentrate on major faults. Published time-dependent models for Marmara (e.g. Parsons et al. 2000: 62±15% chance of strong shaking in Istanbul in 30 years, 32±12% in 10) are higher than this time-independent estimate, which ignores time since the last large event.")}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ForecastChip() {
  const lang = useAtlas((s) => s.lang);
  const { show, model, data, set } = useForecast();
  if (!show || !data) return null;
  const grad = `linear-gradient(90deg, rgba(89,31,13,.4), #b0452a, #ffb547, #fff2c0)`;
  return (
    <div className="pointer-events-auto absolute left-1/2 top-3 z-10 w-[min(560px,92%)] -translate-x-1/2 rounded-xl border border-amber/50 bg-panel/92 px-3 py-2 text-[11.5px]" data-testid="forecast-chip">
      <div className="flex items-center justify-between gap-2">
        <span className="text-amber">{model === "best"
          ? L(lang, "2027 · M≥6 olasılık yoğunluğu (test edilen sismisite modeli)", "2027 · M≥6 probability density (tested seismicity model)")
          : L(lang, "2027 · M≥6 olasılık yoğunluğu (fay + kayma açığı modeli, testte geride kaldı)", "2027 · M≥6 density (fault + slip-deficit model, lost in the test)")}</span>
        <span className="flex gap-2">
          <button type="button" className="text-muted hover:text-ink" onClick={() => set({ model: model === "best" ? "fault" : "best" })} data-testid="forecast-toggle">{model === "best" ? L(lang, "Fay modeli", "Fault model") : L(lang, "Test edilen model", "Tested model")}</button>
          <button type="button" className="text-muted hover:text-ink" onClick={() => set({ show: false, open: true })}>{L(lang, "Panel", "Panel")}</button>
          <button type="button" className="text-muted hover:text-ink" onClick={() => set({ show: false })} data-testid="forecast-chip-close">✕</button>
        </span>
      </div>
      <div className="mt-1 h-2 rounded" style={{ background: grad }} />
      <div className="num mt-0.5 flex justify-between text-[10px] text-muted">
        <span>{L(lang, "10 km'lik hücre başına yılda", "per 10 km cell per year")} 10^{FC_LO}</span><span>10^{FC_HI}</span>
      </div>
    </div>
  );
}
