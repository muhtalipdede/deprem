"use client";
// "Desenler" (patterns): statistical regularities in the historical catalogue, each tested against a
// baseline, with an honest verdict. None of them is a prediction method.
import { useEffect } from "react";
import { useAtlas } from "@/lib/store";
import { loadPatterns, usePatterns, type Verdict } from "@/lib/patterns";
import { closeStory, useStory } from "@/lib/story";

const OBS = "#ffb547";
const BASE = "#8a95a8";
const L = (lang: "tr" | "en", tr: string, en: string) => (lang === "tr" ? tr : en);
const pct = (v: number, lang: "tr" | "en") => `${lang === "tr" ? "%" : ""}${(v * 100).toFixed(v < 0.1 ? 1 : 0)}${lang === "tr" ? "" : "%"}`;
const num = (v: number, d = 2, lang: "tr" | "en" = "tr") => (lang === "tr" ? v.toFixed(d).replace(".", ",") : v.toFixed(d));

function Badge({ v, lang }: { v: Verdict; lang: "tr" | "en" }) {
  const map = {
    holds: ["✓", L(lang, "Veride tutuyor", "Holds in the data"), "border-[#5dffa8]/50 text-[#8dffc0]"],
    weak: ["~", L(lang, "Zayıf / kısmen", "Weak / partial"), "border-[#ffd36b]/50 text-[#ffe08f]"],
    does_not_hold: ["✕", L(lang, "Tutmuyor / kanıt yok", "Does not hold / no evidence"), "border-[#ff7a8a]/50 text-[#ff9aa6]"],
  }[v];
  return <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] ${map[2]}`} data-verdict={v}>{map[0]} {map[1]}</span>;
}

// ---- tiny SVG charts (single axis, thin marks, native <title> tooltips) ----
const W = 300, H = 110, P = { l: 34, r: 8, t: 8, b: 18 };
const sx = (v: number, a: number, b: number) => P.l + ((v - a) / (b - a || 1)) * (W - P.l - P.r);
const sy = (v: number, a: number, b: number) => H - P.b - ((v - a) / (b - a || 1)) * (H - P.t - P.b);
const Axis = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img">{children}</svg>
);
const tick = "fill-[#7f8aa0] text-[8.5px]";

function Bars({ items }: { items: [string, number, string][] }) {
  const max = Math.max(...items.map((i) => i[1])) * 1.15;
  const bh = 18;
  return (
    <Axis>
      {items.map(([label, v, color], k) => {
        const y = P.t + k * (bh + 10);
        const w = ((W - 120 - P.r) * v) / max;
        return (
          <g key={label}>
            <text x={0} y={y + 12} className="fill-[#b9c3d6] text-[9px]">{label}</text>
            <rect x={116} y={y} width={Math.max(w, 2)} height={bh} rx={3} fill={color}><title>{`${label}: ${(v * 100).toFixed(1)}%`}</title></rect>
            <text x={120 + w} y={y + 12.5} className="fill-[#e6ecf7] text-[9px]">{`${(v * 100).toFixed(1)}%`}</text>
          </g>
        );
      })}
    </Axis>
  );
}

function Strip({ obs, ctl, labels, refX = 0 }: { obs: number[]; ctl: number[]; labels: [string, string]; refX?: number }) {
  const all = [...obs, ...ctl];
  const a = Math.min(...all, refX), b = Math.max(...all, refX);
  const row = (vals: number[], y: number, c: string, lab: string) => vals.map((v, i) => (
    <circle key={i} cx={sx(v, a, b)} cy={y + ((i * 7919) % 11) - 5} r={vals === obs ? 3.2 : 2.2} fill={c} fillOpacity={vals === obs ? 0.95 : 0.5}>
      <title>{`${lab}: ${v.toFixed(2)}`}</title></circle>));
  const med = (v: number[]) => [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)];
  return (
    <Axis>
      <line x1={sx(refX, a, b)} x2={sx(refX, a, b)} y1={P.t} y2={H - P.b} stroke="#3a4660" strokeDasharray="3 3" />
      <text x={P.l} y={18} className="fill-[#b9c3d6] text-[9px]">{labels[0]}</text>
      <text x={P.l} y={58} className="fill-[#b9c3d6] text-[9px]">{labels[1]}</text>
      {row(obs, 34, OBS, labels[0])}
      {row(ctl, 74, BASE, labels[1])}
      {obs.length > 0 && <line x1={sx(med(obs), a, b)} x2={sx(med(obs), a, b)} y1={24} y2={44} stroke={OBS} strokeWidth={2} />}
      {ctl.length > 0 && <line x1={sx(med(ctl), a, b)} x2={sx(med(ctl), a, b)} y1={64} y2={84} stroke="#c9d1df" strokeWidth={2} />}
      <text x={sx(a, a, b)} y={H - 4} className={tick}>{a.toFixed(1)}</text>
      <text x={sx(b, a, b)} y={H - 4} textAnchor="end" className={tick}>{b.toFixed(1)}</text>
    </Axis>
  );
}

function Bath({ values, refV, mean }: { values: number[]; refV: number; mean: number }) {
  const a = 0, b = Math.max(3, ...values);
  const bins = Array.from({ length: Math.ceil(b / 0.25) }, (_, i) => values.filter((v) => v >= i * 0.25 && v < (i + 1) * 0.25).length);
  const mx = Math.max(...bins);
  return (
    <Axis>
      {bins.map((c, i) => (
        <rect key={i} x={sx(i * 0.25, a, b) + 1} y={sy(c, 0, mx)} width={sx(0.25, a, b) - sx(0, a, b) - 2} height={sy(0, 0, mx) - sy(c, 0, mx)} rx={2} fill={OBS}>
          <title>{`ΔM ${(i * 0.25).toFixed(2)}–${((i + 1) * 0.25).toFixed(2)}: ${c}`}</title></rect>))}
      <line x1={sx(refV, a, b)} x2={sx(refV, a, b)} y1={P.t} y2={H - P.b} stroke="#e6ecf7" strokeDasharray="3 3" />
      <text x={sx(refV, a, b) + 3} y={P.t + 8} className="fill-[#e6ecf7] text-[8.5px]">Båth 1,2</text>
      <line x1={sx(mean, a, b)} x2={sx(mean, a, b)} y1={P.t + 12} y2={H - P.b} stroke={OBS} strokeWidth={1.5} />
      {[0, 1, 2, 3].map((v) => <text key={v} x={sx(v, a, b)} y={H - 4} textAnchor="middle" className={tick}>{v}</text>)}
    </Axis>
  );
}

const SEQ_NAME: Record<string, string> = {
  "izmit-1999": "İzmit 1999", "duzce-1999": "Düzce 1999", "van-2011": "Van 2011", "elazig-2020": "Elazığ 2020",
  "izmir-2020": "İzmir (Sisam) 2020", "kahramanmaras-2023": "Kahramanmaraş 2023", "silivri-2025": "Silivri 2025",
  "sindirgi-2025": "Sındırgı 2025",
};

function OmoriDots({ items }: { items: [string, number][] }) {
  const a = 0.5, b = 1.7, L0 = 112;
  const sx = (v: number, a: number, b: number) => L0 + ((v - a) / (b - a)) * (W - L0 - P.r);
  return (
    <Axis>
      <line x1={sx(1, a, b)} x2={sx(1, a, b)} y1={P.t} y2={H - P.b} stroke="#3a4660" strokeDasharray="3 3" />
      {items.map(([id, p], i) => {
        const y = P.t + 4 + i * ((H - P.t - P.b - 6) / Math.max(items.length - 1, 1));
        return (
          <g key={id}>
            <text x={0} y={y + 3} className="fill-[#b9c3d6] text-[8px]">{SEQ_NAME[id] ?? id}</text>
            <circle cx={sx(p, a, b)} cy={y} r={3.5} fill={OBS}><title>{`${SEQ_NAME[id] ?? id}: p = ${p}`}</title></circle>
          </g>
        );
      })}
      {[0.6, 1, 1.4].map((v) => <text key={v} x={sx(v, a, b)} y={H - 4} textAnchor="middle" className={tick}>{v}</text>)}
    </Axis>
  );
}

function Migration({ points }: { points: [number, number, number][] }) {
  const a = 1935, b = 2003, lo = 29, hi = 40.5;
  // longitude on the vertical axis, east up: a westward march reads as a descending staircase
  return (
    <Axis>
      <polyline fill="none" stroke={OBS} strokeOpacity={0.5} strokeWidth={1.5}
        points={points.map(([t, lon]) => `${sx(t, a, b)},${sy(lon, lo, hi)}`).join(" ")} />
      {points.map(([t, lon, m]) => (
        <circle key={t} cx={sx(t, a, b)} cy={sy(lon, lo, hi)} r={2 + (m - 6.8) * 4} fill={OBS} stroke="#0b1020" strokeWidth={1.5}>
          <title>{`${Math.floor(t)} · M${m} · ${lon.toFixed(1)}°D`}</title></circle>))}
      {[1940, 1960, 1980, 2000].map((v) => <text key={v} x={sx(v, a, b)} y={H - 4} textAnchor="middle" className={tick}>{v}</text>)}
      {[30, 35, 40].map((v) => <text key={v} x={P.l - 4} y={sy(v, lo, hi) + 3} textAnchor="end" className={tick}>{v}°</text>)}
    </Axis>
  );
}

function Annual({ counts, start }: { counts: number[]; start: number }) {
  const mx = Math.max(...counts);
  const bw = (W - P.l - P.r) / counts.length;
  return (
    <Axis>
      {counts.map((c, i) => c > 0 && (
        <rect key={i} x={P.l + i * bw} y={sy(c, 0, mx)} width={Math.max(bw - 0.6, 0.8)} height={sy(0, 0, mx) - sy(c, 0, mx)} fill={OBS}>
          <title>{`${start + i}: ${c}`}</title></rect>))}
      {[1900, 1950, 2000].map((v) => <text key={v} x={P.l + (v - start) * bw} y={H - 4} textAnchor="middle" className={tick}>{v}</text>)}
      <text x={P.l - 4} y={sy(mx, 0, mx) + 3} textAnchor="end" className={tick}>{mx}</text>
      <text x={P.l - 4} y={sy(0, 0, mx)} textAnchor="end" className={tick}>0</text>
    </Axis>
  );
}

function GR({ m, rate, large, b }: { m: number[]; rate: number[]; large: [number, number][]; b: number }) {
  const a = m[0], z = 7.2, ylo = -3, yhi = Math.ceil(Math.log10(rate[0]));
  const lg = (v: number) => Math.log10(Math.max(v, 1e-4));
  const ext = (x: number) => lg(rate[0]) - b * (x - a);
  return (
    <Axis>
      <polyline fill="none" stroke={OBS} strokeWidth={2} points={m.map((x, i) => `${sx(x, a, z)},${sy(lg(rate[i]), ylo, yhi)}`).join(" ")} />
      <line x1={sx(m[m.length - 1], a, z)} y1={sy(ext(m[m.length - 1]), ylo, yhi)} x2={sx(z, a, z)} y2={sy(ext(z), ylo, yhi)} stroke={OBS} strokeDasharray="4 3" strokeOpacity={0.7} />
      {large.map(([k, v]) => (
        <circle key={k} cx={sx(k, a, z)} cy={sy(lg(v), ylo, yhi)} r={3.5} fill="#e6ecf7"><title>{`M≥${k}: ${v.toFixed(3)}/yıl (USGS 1900+)`}</title></circle>))}
      {[3, 4, 5, 6, 7].map((v) => <text key={v} x={sx(v, a, z)} y={H - 4} textAnchor="middle" className={tick}>M{v}</text>)}
      {[-2, 0, 2].filter((v) => v <= yhi).map((v) => <text key={v} x={P.l - 4} y={sy(v, ylo, yhi) + 3} textAnchor="end" className={tick}>{`10^${v}`}</text>)}
    </Axis>
  );
}

// ---- cards ----
function Card({ title, verdict, lang, children, finding, caveat, testid }: {
  title: string; verdict: Verdict; lang: "tr" | "en"; children: React.ReactNode; finding: string; caveat: string; testid: string;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line/80 bg-panel/92 p-3" data-testid={`pattern-${testid}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-[13px] font-semibold leading-tight text-ink">{title}</h3>
        <Badge v={verdict} lang={lang} />
      </div>
      {children}
      <p className="text-[11.5px] leading-snug text-[#d5dceb]">{finding}</p>
      <p className="text-[10.5px] leading-snug text-muted">{caveat}</p>
    </div>
  );
}

export default function PatternsPanel() {
  const lang = useAtlas((s) => s.lang);
  const { open, data, set } = usePatterns();
  useEffect(() => { if (open) loadPatterns().catch((e) => console.error("patterns", e)); }, [open]);
  if (!open) return null;
  const P = (id: string) => data?.patterns.find((p) => p.id === id);
  const f = P("foreshocks"), bv = P("b_value"), q = P("quiescence"), ba = P("bath"), om = P("omori"), nm = P("naf_migration"), cl = P("clustering"), gr = P("gutenberg");
  const showNaf = () => {
    if (useStory.getState().active) closeStory();
    set({ open: false, showNaf: true });
    useAtlas.getState().set({ layers: { ...useAtlas.getState().layers, volumes: false, faults: true } as any });
  };
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-start justify-center overflow-y-auto bg-abyss/75 p-3 pt-16 backdrop-blur-sm md:p-8 md:pt-20"
      onClick={() => set({ open: false })} data-testid="patterns-panel">
      <div className="w-full max-w-[1100px]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold text-ink">{L(lang, "Geçmiş verideki desenler", "Patterns in the historical data")}</h2>
            <p className="max-w-[760px] text-[12.5px] text-muted">{L(lang,
              "Her desen bu katalogda, rastgele zamanlara/yerlere ya da fiziksel bir beklentiye karşı test edildi. \"Tutuyor\" demek, desenin bu veride şansla açıklanamadığı anlamına gelir; bir deprem tahmin yöntemi olduğu anlamına gelmez.",
              "Each pattern was tested on this catalogue against random times/places or a physical expectation. \"Holds\" means the pattern is not explained by chance in this data; it does not make it a prediction method.")}
              {data && <span className="num"> {L(lang, "Küçük deprem kataloğu", "Small-event catalogue")}: {data.catalog_period[0]} → {data.catalog_period[1]}; {L(lang, "büyük depremler: USGS 1900+", "large events: USGS 1900+")}.</span>}</p>
          </div>
          <button type="button" className="rounded-md border border-line px-2 py-1 text-[12px] text-muted hover:text-ink" onClick={() => set({ open: false })} data-testid="patterns-close">✕</button>
        </div>
        {!data && <p className="text-[12px] text-muted">…</p>}
        {data && (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {nm && (
              <Card testid="naf" lang={lang} verdict={nm.verdict} title={L(lang, "KAF'ta batıya göç eden kırılmalar (1939–1999)", "Westward-migrating ruptures on the NAF (1939–1999)")}
                finding={L(lang,
                  `${nm.n} büyük depremin (M≥6,8) ${nm.steps} adımının ${nm.westward_steps}'sı bir öncekinin batısında. Sıra korelasyonu ρ = ${num(nm.spearman_rho, 2)}; rastgele sıralamada bu kadar güçlü batıya eğilim olasılığı p = ${num(nm.p_value_permutation, 3)}.`,
                  `${nm.westward_steps} of ${nm.steps} steps between ${nm.n} large (M≥6.8) events moved west. Rank correlation ρ = ${nm.spearman_rho}; chance of a westward trend this strong under random order p = ${nm.p_value_permutation}.`)}
                caveat={L(lang,
                  "Fiziksel açıklaması gerilme aktarımı (Stein vd. 1997): her kırılma komşu bölümü yükler. Ama sıradaki depremin ne zaman olacağını söylemez (1967→1999 arası 32 yıl). Seçim kriterleri (M≥6,8, Erzincan–İzmit ana kolu) sonucu etkiler; n küçük.",
                  "The physical explanation is stress transfer (Stein et al. 1997): each rupture loads the next segment. It says nothing about when the next one comes (32 years between 1967 and 1999). Selection (M≥6.8, Erzincan–İzmit strand) matters; n is small.")}>
                <Migration points={nm.chart.points} />
                <button type="button" onClick={showNaf} data-testid="pattern-naf-show"
                  className="self-start rounded-md border border-amber/50 px-2 py-0.5 text-[11px] text-amber hover:bg-amber/10">{L(lang, "◉ Haritada göster", "◉ Show on map")}</button>
              </Card>
            )}
            {f && (
              <Card testid="foreshocks" lang={lang} verdict={f.verdict} title={L(lang, "Öncü depremler", "Foreshocks")}
                finding={L(lang,
                  `M≥5,5 ana şokların ${pct(f.share, lang)}'inden önceki 7 günde, 20 km içinde M≥3 deprem var. Aynı yerde rastgele bir 7 günde bu oran ${pct(f.share_by_chance, lang)} (yaklaşık ${num(f.gain, 1)} kat; p < 0,001).`,
                  `${pct(f.share, lang)} of M≥5.5 mainshocks had an M≥3 event within 20 km in the 7 days before. In a random 7-day window at the same place: ${pct(f.share_by_chance, lang)} (about ${f.gain}×; p < 0.001).`)}
                caveat={L(lang,
                  `Ters yönden bakınca: ${f.m4_events.toLocaleString("tr-TR")} adet M≥4 depremin yalnızca ${f.m4_followed_by_larger}'i (${pct(f.m4_followed_share, lang)}) 7 gün içinde daha büyük bir M≥5,5 ile izlendi. Yani öncüler gerçek ama bir depremin öncü olup olmadığı önceden anlaşılamıyor.`,
                  `Seen the other way: only ${f.m4_followed_by_larger} of ${f.m4_events.toLocaleString("en-US")} M≥4 events (${pct(f.m4_followed_share, lang)}) were followed by a larger M≥5.5 within 7 days. Foreshocks are real, but they cannot be recognised in advance.`)}>
                <Bars items={[[L(lang, "Ana şoktan önce (gözlenen)", "Before mainshocks"), f.share, OBS], [L(lang, "Rastgele 7 gün (şans)", "Random 7 days"), f.share_by_chance, BASE], [L(lang, "M≥4 → daha büyük geldi", "M≥4 → larger followed"), f.m4_followed_share, "#e6ecf7"]]} />
              </Card>
            )}
            {ba && (
              <Card testid="bath" lang={lang} verdict={ba.verdict} title={L(lang, "En büyük artçı ≈ ana şok − 1,2 (Båth yasası)", "Largest aftershock ≈ mainshock − 1.2 (Båth's law)")}
                finding={L(lang,
                  `${ba.n_mainshocks} ana şokta fark ortalaması ${num(ba.mean_dm, 2)} (standart sapma ${num(ba.sd_dm, 2)}). Dünya genelindeki 1,2 değeriyle uyumlu.`,
                  `Over ${ba.n_mainshocks} mainshocks the mean gap is ${ba.mean_dm} (SD ${ba.sd_dm}), consistent with the global 1.2.`)}
                caveat={L(lang,
                  "Dağılım geniş: bazı dizilerde artçı ana şoka çok yakın büyüklükte (ör. 2023'te M7,6). Ortalama tutarlı, tek bir dizi için kesin değil.",
                  "The spread is wide: in some sequences the largest aftershock is close to the mainshock (e.g. M7.6 in 2023). The mean is stable; a single sequence is not.")}>
                <Bath values={ba.chart.values} refV={1.2} mean={ba.mean_dm} />
              </Card>
            )}
            {om && (
              <Card testid="omori" lang={lang} verdict={om.verdict} title={L(lang, "Artçılar zamanla 1/t gibi azalır (Omori)", "Aftershocks decay like 1/t (Omori)")}
                finding={L(lang,
                  `${om.sequences.length} hikâye dizisinde Omori üssü p, medyan ${num(om.median_p, 2)}; hepsi 0,7–1,5 aralığında.`,
                  `Across ${om.sequences.length} story sequences the Omori exponent p has median ${om.median_p}; all lie within 0.7–1.5.`)}
                caveat={L(lang,
                  "En güçlü ve en tekrarlanabilir desen; ETAS artçı olasılık tahminlerinin temeli bu. Uzun c değerleri (Van, Kahramanmaraş) ilk saatlerde kataloğun eksik kaldığını gösteriyor.",
                  "The strongest, most repeatable pattern, and the basis of ETAS aftershock forecasts. Long c values (Van, Kahramanmaraş) reflect missing events in the first hours.")}>
                <OmoriDots items={om.chart.items} />
              </Card>
            )}
            {gr && (
              <Card testid="gutenberg" lang={lang} verdict={gr.verdict} title={L(lang, "Küçükten büyüğe sayı yasası (Gutenberg–Richter)", "Magnitude–frequency law (Gutenberg–Richter)")}
                finding={L(lang,
                  `2008 sonrası küçük depremlerden b = ${num(gr.b, 2)}. Buradan yüzyılda ${num(gr.predicted_per_century["7.0"], 1)} adet M≥7 beklenir; USGS 1900+ kaydında ${num(gr.observed_per_century["7.0"], 1)} var. M≥6 için tahmin ${num(gr.predicted_per_century["6.0"], 0)}, gözlem ${num(gr.observed_per_century["6.0"], 0)}.`,
                  `From post-2008 small events b = ${gr.b}. That implies ${gr.predicted_per_century["7.0"]} M≥7 per century; USGS 1900+ shows ${gr.observed_per_century["7.0"]}. For M≥6: ${gr.predicted_per_century["6.0"]} predicted vs ${gr.observed_per_century["6.0"]} observed.`)}
                caveat={L(lang,
                  "M6 için yasa çok iyi tutuyor, M7'de büyük depremleri ~3 kat az tahmin ediyor. Büyük faylar küçük depremlerin ima ettiğinden daha sık büyük kırılma üretiyor olabilir; bu, tehlike hesaplarında doğrudan G–R uzatmasının riskli olduğunu gösterir.",
                  "The law fits well at M6 but underestimates M≥7 by ~3×. Major faults may produce large ruptures more often than small events imply, so naive G–R extrapolation is risky for hazard.")}>
                <GR m={gr.chart.m} rate={gr.chart.annual_cum} large={gr.chart.observed_large} b={gr.b} />
              </Card>
            )}
            {cl && (
              <Card testid="clustering" lang={lang} verdict={cl.verdict} title={L(lang, "Büyük depremler kümelenir mi? (M≥6, 1900+)", "Do large earthquakes cluster? (M≥6, 1900+)")}
                finding={L(lang,
                  `${cl.n_all} depremde aralar arası değişkenlik katsayısı ${num(cl.cv_all, 2)}; artçılar çıkarılınca ${num(cl.cv_declustered, 2)}. Rastgele (Poisson) beklenti aralığı ${num(cl.poisson_cv_95[0], 2)}–${num(cl.poisson_cv_95[1], 2)}.`,
                  `Over ${cl.n_all} events the inter-event coefficient of variation is ${cl.cv_all}; ${cl.cv_declustered} after removing aftershocks. Random (Poisson) range ${cl.poisson_cv_95[0]}–${cl.poisson_cv_95[1]}.`)}
                caveat={L(lang,
                  "Bölge ölçeğinde büyük depremlerin zamanlaması rastgeleden ayırt edilemiyor; \"sıra geldi\" türü düzenli bir döngü görünmüyor. Kümelenme fay ölçeğinde (KAF göçü) var, ülke ölçeğinde zayıf.",
                  "At regional scale the timing of large events cannot be told apart from random; no regular \"it's due\" cycle shows. Clustering exists at fault scale (NAF migration) but is weak country-wide.")}>
                <Annual counts={cl.chart.counts} start={cl.chart.start} />
              </Card>
            )}
            {q && (
              <Card testid="quiescence" lang={lang} verdict={q.verdict} title={L(lang, "Büyük depremden önce sessizlik", "Quiescence before large events")}
                finding={L(lang,
                  `${q.n_mainshocks} ana şokun önceki yılında, artçılar ayıklanmış M≥2 oranı önceki 3 yıla göre değişmemiş (medyan log oranı ${num(q.median_log_ratio_mainshocks, 2)}); rastgele noktalarda ${num(q.median_log_ratio_controls, 2)}. Fark anlamlı değil (p = ${num(q.p_value, 2)}).`,
                  `In the year before ${q.n_mainshocks} mainshocks the declustered M≥2 rate did not change vs the prior 3 years (median log ratio ${q.median_log_ratio_mainshocks}); controls ${q.median_log_ratio_controls}. Not significant (p = ${q.p_value.toFixed(2)}).`)}
                caveat={L(lang,
                  "İlk denemede güçlü bir \"sessizlik\" çıktı ama yapaydı: standart ayıklama yöntemi ana şoktan önceki ayları da siliyordu. Yalnızca artçıları ayıklayınca etki kayboldu.",
                  "A first pass showed strong quiescence, but it was an artefact: standard declustering also deleted the months before each mainshock. Removing only aftershocks made it disappear.")}>
                <Strip obs={q.chart.observed} ctl={q.chart.control} labels={[L(lang, "Ana şok öncesi", "Pre-mainshock"), L(lang, "Rastgele", "Random")]} />
              </Card>
            )}
            {bv && (
              <Card testid="b-value" lang={lang} verdict={bv.verdict} title={L(lang, "Ana şoktan önce b-değeri düşer mi?", "Does b drop before mainshocks?")}
                finding={L(lang,
                  `Yeterli verisi olan ${bv.n_mainshocks} ana şokta b medyanı ${num(bv.median_db_mainshocks, 2)} değişmiş, ${bv.n_controls} rastgele noktada ${num(bv.median_db_controls, 2)}. Yön beklenen gibi (düşüş) ama anlamlı değil (p = ${num(bv.p_value, 2)}).`,
                  `In ${bv.n_mainshocks} mainshocks with enough data, b changed by a median ${bv.median_db_mainshocks} vs ${bv.median_db_controls} at ${bv.n_controls} random points. The sign is as expected (a drop) but not significant (p = ${bv.p_value.toFixed(2)}).`)}
                caveat={L(lang,
                  "Literatürde önerilen bir öncü işaret, ama burada örnek çok küçük ve b-değeri tahminleri gürültülü. Bu katalogla kanıtlanamıyor.",
                  "A precursor proposed in the literature, but the sample here is very small and b estimates are noisy. This catalogue cannot support it.")}>
                <Strip obs={bv.chart.observed} ctl={bv.chart.control} labels={[L(lang, "Ana şok öncesi", "Pre-mainshock"), L(lang, "Rastgele", "Random")]} />
              </Card>
            )}
          </div>
        )}
        {data && <p className="mt-3 max-w-[900px] text-[11px] text-muted">{L(lang,
          "Sonuç: Artçı davranışı (Omori, Båth, G–R) güçlü ve tekrarlanabilir; bu yüzden olasılıksal tahminler artçılar için iyi çalışır. Öncü ve göç desenleri istatistiksel olarak var ama ana şoku önceden ayırt etmeye yetmiyor. Sessizlik ve b-değeri gibi önerilen öncüler bu veride tutmuyor.",
          "Bottom line: aftershock behaviour (Omori, Båth, G–R) is strong and repeatable, which is why probabilistic aftershock forecasts work. Foreshock and migration patterns are statistically real but do not identify a mainshock in advance. Proposed precursors such as quiescence and b-value drops do not hold in this data.")}</p>}
      </div>
    </div>
  );
}

export function NafChip() {
  const lang = useAtlas((s) => s.lang);
  const show = usePatterns((s) => s.showNaf);
  const n = usePatterns((s) => s.data?.patterns.find((p) => p.id === "naf_migration")?.n ?? 0);
  if (!show) return null;
  return (
    <div className="pointer-events-auto absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber/50 bg-panel/92 px-3 py-1 text-[12px] text-amber" data-testid="naf-chip">
      <span>{L(lang, `KAF 1939–1999: büyük kırılmalar sırayla batıya ilerledi (1 → ${n})`, `NAF 1939–1999: large ruptures stepped west in sequence (1 → ${n})`)}</span>
      <button type="button" className="text-muted hover:text-ink" onClick={() => usePatterns.getState().set({ showNaf: false, open: true })}>{L(lang, "Desenlere dön", "Back to patterns")}</button>
      <button type="button" className="text-muted hover:text-ink" onClick={() => usePatterns.getState().set({ showNaf: false })} data-testid="naf-chip-close">✕</button>
    </div>
  );
}
