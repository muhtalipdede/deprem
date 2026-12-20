"use client";
import { DEPTH_STOPS } from "@/lib/colors";
import { fmtNum, useT } from "@/lib/i18n";
import { useAtlas } from "@/lib/store";
import { Stat } from "./ui";
import { DEFICIT_MAX, DEFICIT_STOPS } from "../scene/Gaps";

function Legend() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const layers = useAtlas((s) => s.layers);
  const grad = `linear-gradient(90deg, ${DEPTH_STOPS.filter(([d]) => d <= 70).map(([d, c]) => `${c} ${(d / 70) * 100}%`).join(",")})`;
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px] text-muted"><span>{t("depthKm")}</span></div>
      <div className="h-2 rounded" style={{ background: grad }} />
      <div className="num mt-0.5 flex justify-between text-[10px] text-muted"><span>0</span><span>12</span><span>20</span><span>35</span><span>70+</span></div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted">
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[#9fd4ff]" />{t("measured")}</span>
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-amber" />{t("inferred")}</span>
        <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-muted" />{t("visual")}</span>
        <span className="flex items-center gap-1"><span className="inline-block h-[2px] w-3 bg-fault" />{t("faults")}</span>
      </div>
      {layers.faultSurfaces && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted">
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-[#4fd8ff]" />{lang === "tr" ? "doğrultu atımlı" : "strike-slip"}</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-[#5dffa8]" />{lang === "tr" ? "normal" : "normal"}</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-3 rounded-sm bg-[#ff5fd2]" />{lang === "tr" ? "ters/bindirme" : "reverse/thrust"}</span>
        </div>
      )}
      {layers.gaps && <GapsLegend />}
      {layers.plates && (
        <p className="mt-2 text-[10.5px] leading-snug text-muted" data-testid="plates-legend">
          <span className="text-[#d38bff]">━</span> {lang === "tr"
            ? "Plaka sınırları (Bird 2003). Oklar ve akan çizgiler Avrasya sabit kabul edilerek GPS Euler vektörlerinden (Aktuğ vd. 2009) hesaplanan rijit plaka hızlarıdır. Akış hızlandırılmıştır: 1 sn = 1 milyon yıl."
            : "Plate boundaries (Bird 2003). Arrows and streaks are rigid-plate velocities from GPS Euler vectors (Aktuğ et al. 2009), Eurasia fixed. Flow is accelerated: 1 s = 1 Myr."}
        </p>
      )}
    </div>
  );
}

function GapsLegend() {
  const lang = useAtlas((s) => s.lang);
  const g = useAtlas((s) => s.assets.gaps);
  if (!g) return null;
  const tr = lang === "tr";
  const grad = `linear-gradient(90deg, ${DEFICIT_STOPS.map(([v, c]) => `${c} ${(v / DEFICIT_MAX) * 100}%`).join(",")})`;
  const rc = g.rate_check;
  return (
    <div className="mt-2 text-[10.5px] leading-snug text-muted" data-testid="gaps-legend">
      <div className="mb-1 text-[11px] text-ink">{tr ? "Kayma açığı (m) = fay hızı × son büyük depremden beri geçen süre" : "Slip deficit (m) = fault slip rate × time since the last large rupture"}</div>
      <div className="h-2 rounded" style={{ background: grad }} />
      <div className="num mt-0.5 flex justify-between text-[10px]"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5+</span></div>
      <p className="mt-1.5">
        <span className="text-white">━</span> {tr ? "beyaz çekirdek: 1900'den beri Mw≥6.5 yok, değer alt sınırdır (≥ " : "white core: no Mw≥6.5 since 1900, value is a lower bound (≥ "}{new Date().getFullYear() - g.start_year}{tr ? " yıl)." : " yr)."}
        {" "}<span className="text-[#73f2ff]">━</span> {tr ? "USGS Mw≥6.5 depremlerin basitleştirilmiş kırık uzunluğu (Wells & Coppersmith 1994; 8 hikâye depremi için artçı tabanlı model)." : "simplified rupture extent of USGS Mw≥6.5 events (Wells & Coppersmith 1994; aftershock-based model for the 8 story events)."}
      </p>
      <p className="mt-1">{tr
        ? "Hız GEM fay veri tabanından. Sabit yükleme ve son depremde tam boşalma varsayılır. 1900 öncesi tarihsel depremler dahil değildir. Büyük tek yönlü kırıklar (ör. 1939 Erzincan ~360 km) regresyondan uzundur; bu yüzden orta KAF gibi yerlerde açık olduğundan büyük görünebilir. Bu bir olasılık ya da tahmin değil, birikmiş gerinim göstergesidir."
        : "Rates from the GEM fault database. Assumes steady loading and full release in the last event. Pre-1900 historical ruptures are not included. Large unilateral ruptures (e.g. 1939 Erzincan ~360 km) exceed the regression, so deficits along parts of the central NAF can be overstated. An indicator of accumulated strain, not a probability or forecast."}</p>
      {rc && <p className="mt-1">{tr
        ? `Kontrol: plaka sınırındaki hızlı faylarda GEM hızı medyanı ${rc.gem_median_mm_yr} mm/yıl, GPS plaka modelinin doğrultu bileşeni ${rc.plate_model_median_mm_yr} mm/yıl.`
        : `Check: on fast boundary faults the median GEM rate is ${rc.gem_median_mm_yr} mm/yr vs ${rc.plate_model_median_mm_yr} mm/yr strike-parallel from the GPS plate model.`}</p>}
    </div>
  );
}

function Selection() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const sel = useAtlas((s) => s.selection);
  const recon = useAtlas((s) => s.recon);
  if (!sel || !recon) return <p className="text-[11.5px] text-muted">{t("selectHint")}</p>;
  const n = (v: number | null | undefined, d = 0) => fmtNum(v, lang, d);
  const req = recon.meta?.request ?? {};
  if (sel.kind === "structure") {
    const s = recon.structures.find((x) => x.id === sel.id);
    if (!s) return null;
    return (
      <div data-testid="selection-details">
        <div className="mb-1 flex items-center justify-between"><span className="text-[13px] font-semibold text-gold">{t("structure")} {s.id}</span>
          <span className="text-[10px] uppercase tracking-wider text-amber">{lang === "tr" ? "yoğunluk hacmi" : "density volume"}</span></div>
        <Stat label={t("supportingEvents")} value={n(s.n_events)} tone="measured" />
        {s.n_events_fixed_depth != null && <Stat label={t("fixedDepthEvents")} value={`${n(s.n_events_fixed_depth)} (${n((100 * s.n_events_fixed_depth) / Math.max(s.n_events, 1))} %)`} tone="measured" />}
        <Stat label={t("depthRange")} value={`${n(s.depth_min_km, 1)} – ${n(s.depth_max_km, 1)} km`} tone="inferred" />
        <Stat label={t("volume")} value={`${n(s.volume_km3)} km³`} tone="inferred" />
        {s.centroid?.lat != null && <Stat label="φ, λ" value={`${n(s.centroid.lat, 2)}°, ${n(s.centroid.lon, 2)}°`} tone="inferred" />}
        {s.unsupported_volume_fraction != null && <Stat label={t("unsupported")} value={`${n(100 * s.unsupported_volume_fraction, 1)} %`} tone="inferred" />}
        {s.bootstrap_stability != null && <Stat label={t("stability")} value={`${n(100 * s.bootstrap_stability)} %`} tone="inferred" />}
        {s.possible_smoothing_bridge != null && <Stat label={t("bridge")} value={s.possible_smoothing_bridge ? (lang === "tr" ? "evet" : "yes") : (lang === "tr" ? "hayır" : "no")} tone="inferred" />}
        {s.possible_smoothing_bridge && <p className="mt-1 text-[11px] leading-snug text-ember">{lang === "tr"
          ? `Bu yapı yarı bant genişliğinde ${s.n_substructures_at_half_bandwidth} ayrı yapıya bölünüyor; bağlantı büyük olasılıkla yumuşatmadan kaynaklanıyor.`
          : `This structure splits into ${s.n_substructures_at_half_bandwidth} separate structures at half bandwidth; the connection is likely a smoothing artefact.`}</p>}
        <div className="mt-2 text-[10.5px] text-muted">{t("parameters")}: σh {req.kde?.bandwidth_h_km} km · σv {req.kde?.bandwidth_v_km} km · {req.kde?.kernel} · {req.kde?.fixed_depth_mode} · f {req.iso?.threshold}</div>
      </div>
    );
  }
  if (sel.kind === "tube") {
    const tb = recon.tubes.find((x) => x.id === sel.id);
    if (!tb) return null;
    return (
      <div data-testid="selection-details">
        <div className="mb-1 flex items-center justify-between"><span className="text-[13px] font-semibold text-gold">{tb.id}</span>
          <span className="text-[10px] uppercase tracking-wider text-ember">{lang === "tr" ? "sismisite tüpü" : "seismicity tube"}</span></div>
        <Stat label={t("supportingEvents")} value={n(tb.n_events)} tone="measured" />
        <Stat label={t("length")} value={`${n(tb.length_km, 1)} km`} tone="inferred" />
        <Stat label={t("radius")} value={`${n(tb.radius_km.median, 1)} km (${n(tb.radius_km.min, 1)}–${n(tb.radius_km.max, 1)})`} tone="inferred" />
        <Stat label={t("linearity")} value={n(tb.linearity, 2)} tone="inferred" />
        <Stat label={t("depthRange")} value={`${n(tb.depth_range_km[0], 1)} – ${n(tb.depth_range_km[1], 1)} km`} tone="inferred" />
        <p className="mt-1 text-[11px] leading-snug text-muted">{lang === "tr"
          ? "Yarıçap, olayların merkez eğriye dik dağılımıdır (konum hatası dahil); fiziksel fay kalınlığı değildir."
          : "Radius is the dispersion of events about the centre-line (including location error), not physical fault thickness."}</p>
      </div>
    );
  }
  const pl = recon.planes.find((x) => x.id === sel.id);
  if (!pl) return null;
  return (
    <div data-testid="selection-details">
      <div className="mb-1 flex items-center justify-between"><span className="text-[13px] font-semibold text-gold">{pl.id}</span>
        <span className="text-[10px] uppercase tracking-wider text-[#c9d4ff]">{t("planes")} · {t("experimental")}</span></div>
      <Stat label={t("strikeDip")} value={`${n(pl.strike_deg)}° / ${n(pl.dip_deg)}°`} tone="inferred" />
      <Stat label={lang === "tr" ? "Kısıtsız eğim" : "Unconstrained dip"} value={`${n(pl.dip_unconstrained_deg)}°`} tone="inferred" />
      <Stat label={t("supportingEvents")} value={`${n(pl.n_inliers)} / ${n(pl.n_events)}`} tone="measured" />
      <Stat label={t("residual")} value={`${n(pl.rms_residual_km, 2)} km`} tone="inferred" />
      <Stat label={lang === "tr" ? "Normal bootstrap (p95)" : "Normal bootstrap (p95)"} value={`${n(pl.normal_bootstrap_deg.p95, 1)}°`} tone="inferred" />
      <Stat label={lang === "tr" ? "Boyut" : "Extent"} value={`${n(pl.length_along_strike_km)} × ${n(pl.width_down_dip_km)} km`} tone="inferred" />
      <Stat label={t("confidence")} value={pl.confidence} tone="inferred" />
      {pl.warnings?.length > 0 && <p className="mt-1 text-[11px] text-ember">{pl.warnings.join("; ")}</p>}
      <p className="mt-1 text-[11px] leading-snug text-muted">{lang === "tr"
        ? "Kümelenmiş hiposantrlardan geçen en uygun düzlem; doğrulanmış bir fay yüzeyi değildir. Min. eğim varsayımı: 30°."
        : "Best-fit plane through clustered hypocentres; not a confirmed fault surface. Minimum-dip assumption: 30°."}</p>
    </div>
  );
}

export default function InfoPanel() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const recon = useAtlas((s) => s.recon);
  const manifest = useAtlas((s) => s.manifest);
  const points = useAtlas((s) => s.points);
  const total = useAtlas((s) => s.pointsTotal);
  const sum = manifest?.summary;
  const iso = recon?.meta?.isosurface;
  const g = recon?.meta?.grid;
  const sel = useAtlas((s) => s.selection);
  const mode = useAtlas((s) => s.mode);
  return (
    <div className="scroll-thin max-h-full space-y-2 overflow-y-auto p-3 text-[12px]" data-testid="info-panel">
      {sel && <div className="rounded-lg border border-amber/40 bg-panel/85 p-3 backdrop-blur"><Selection /></div>}
      <div className="rounded-lg border border-line/80 bg-panel/80 p-3 backdrop-blur"><Legend />
        {!sel && <p className="mt-2 border-t border-line/50 pt-2 text-[10.5px] text-muted">{t("selectHint")}</p>}</div>
      <details className="group rounded-lg border border-line/80 bg-panel/80 backdrop-blur" data-testid="details">
        <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted hover:text-ink">
          <span>{lang === "tr" ? "Ayrıntılar: katalog ve model" : "Details: catalogue and model"}</span>
          <span className="text-[10px] transition-transform group-open:rotate-90">▶</span></summary>
        <div className="space-y-3 px-3 pb-3">
      {recon && (
        <div>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{t("reconstruction")}</div>
          <Stat label={t("structures")} value={`${recon.structures.length} · ${recon.tubes.length} ${t("tubes").toLowerCase()} · ${recon.planes.length} ${lang === "tr" ? "düzlem" : "planes"}`} tone="inferred" />
          {iso && <Stat label={t("tau")} value={`${fmtNum(iso.tau_per_km3, lang, 4)} /km³`} tone="visual" />}
          {iso && <Stat label={t("enclosed")} value={`${fmtNum(100 * iso.fraction_events_enclosed, lang)} %`} tone="inferred" />}
          {g && <Stat label={t("gridRes")} value={`${fmtNum(g.dx, lang, 1)} × ${fmtNum(g.dz, lang, 1)} km`} tone="visual" />}
          {recon.meta?.data?.n_events != null && <Stat label={t("events")} value={fmtNum(recon.meta.data.n_events, lang)} tone="measured" />}
        </div>
      )}
      <div>
        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{t("catalog")} <span className="ml-1 rounded bg-panel-2 px-1 py-px text-[9px] normal-case tracking-normal">{mode === "api" ? "API" : "static"}</span></div>
        <Stat label={t("events")} value={`${fmtNum(points?.n ?? 0, lang)}${total && points && points.n < total ? ` / ${fmtNum(total, lang)}` : ""}`} tone="measured" />
        {sum?.time_range && <Stat label={lang === "tr" ? "Dönem" : "Period"} value={`${sum.time_range[0].slice(0, 10)} → ${sum.time_range[1].slice(0, 10)}`} tone="measured" />}
        {sum?.completeness?.mc != null && <Stat label="Mc" value={fmtNum(sum.completeness.mc, lang, 1)} tone="inferred" />}
        {sum?.sources && <Stat label={t("source")} value={Object.keys(sum.sources).join(", ")} tone="measured" />}
        {sum?.sources && <Stat label={t("fixedDepthShare")} value={`${fmtNum(100 * (Object.values(sum.sources) as any[]).reduce((a, s) => a + s.fixed_depth_fraction * s.n, 0) / Math.max(1, (Object.values(sum.sources) as any[]).reduce((a, s) => a + s.n, 0)), lang)} %`} tone="measured" />}
        {sum?.time_range && Date.parse(sum.time_range[1]) < Date.now() - 180 * 864e5 && (
          <p className="mt-1 text-[11px] leading-snug text-ember">{lang === "tr"
            ? `${t("dataGap")}: katalog ${sum.time_range[1].slice(0, 10)} tarihinde bitiyor. Güncel veriler için senkronizasyon gerekir.`
            : `${t("dataGap")}: the catalog ends on ${sum.time_range[1].slice(0, 10)}. A sync is required for recent data.`}</p>
        )}
      </div>
        </div>
      </details>
    </div>
  );
}
