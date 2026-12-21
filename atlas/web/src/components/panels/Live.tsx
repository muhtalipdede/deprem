"use client";
// Live panel: the latest earthquakes (USGS + EMSC), aftershock probabilities for the next 7 days after
// recent M>=5 events, and how that model did on 247 past Türkiye sequences. Probabilities, not predictions.
import { useEffect, useMemo, useState } from "react";
import { useAtlas } from "@/lib/store";
import { pct } from "@/lib/forecast";
import { afParams, ageClass, fmtAgo, liveSequences, loadLive, placeText, useLive, type LiveSequence } from "@/lib/live";
import { LIVE_COLORS } from "../scene/Live";

const L = (lang: "tr" | "en", tr: string, en: string) => (lang === "tr" ? tr : en);
const fmtM = (m: number, lang: "tr" | "en") => (lang === "tr" ? m.toFixed(1).replace(".", ",") : m.toFixed(1));

export function useNow(ms = 30e3) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

export default function LivePanel() {
  const lang = useAtlas((s) => s.lang);
  const { open, events, af, status, sources, fetchedAt, sel, set } = useLive();
  const now = useNow();
  useEffect(() => { if (open) loadLive(); }, [open]);
  const seqs = useMemo(() => liveSequences(events, afParams(af), now), [events, af, now]);
  const recent = useMemo(() => events.filter((e) => e.mag >= 3).slice(0, 10), [events]);
  if (!open) return null;
  return (
    <div className="pointer-events-auto absolute right-3 top-3 z-20 flex max-h-[58%] lg:max-h-[calc(100%-110px)] w-[min(330px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-line/80 bg-panel/94 shadow-xl backdrop-blur"
      data-testid="live-panel">
      <div className="flex items-center justify-between gap-2 border-b border-line/60 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ff4d5e] opacity-70" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#ff4d5e]" /></span>
          <span className="text-[13px] font-semibold text-ink">{L(lang, "Canlı · son 30 gün", "Live · last 30 days")}</span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button type="button" className="text-muted hover:text-ink" onClick={() => loadLive(true)} title={L(lang, "Yenile", "Refresh")} data-testid="live-refresh">↻</button>
          <button type="button" className="text-muted hover:text-ink" onClick={() => set({ open: false })} data-testid="live-close">✕</button>
        </div>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-2 text-[11.5px] leading-snug">
        <p className="text-[10.5px] text-muted" data-testid="live-status">
          {status === "loading" && !events.length ? L(lang, "Yükleniyor…", "Loading…")
            : status === "error" ? L(lang, "USGS ve EMSC'ye ulaşılamadı.", "Could not reach USGS or EMSC.")
            : <>{events.length} {L(lang, "olay", "events")} · USGS {sources.usgs ?? "–"} · EMSC {sources.emsc ?? "–"}
              {fetchedAt ? <> · {L(lang, "güncellendi", "updated")} {fmtAgo(now - fetchedAt, lang)}</> : null}</>}
        </p>
        <div className="mt-1 flex gap-3 text-[10.5px] text-muted">
          {[L(lang, "24 saat", "24 h"), L(lang, "7 gün", "7 days"), L(lang, "30 gün", "30 days")].map((l, i) => (
            <span key={l} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: LIVE_COLORS[i] }} />{l}</span>))}
        </div>

        {sel && (
          <div className="mt-2 rounded-lg border border-line/70 bg-abyss/50 p-2" data-testid="live-selected">
            <div className="flex justify-between"><span className="font-semibold text-gold">M{fmtM(sel.mag, lang)} · {placeText(sel.place, lang) || "—"}</span>
              <button type="button" className="text-muted hover:text-ink" onClick={() => set({ sel: null })}>✕</button></div>
            <div className="num text-[10.5px] text-muted">{new Date(sel.t).toLocaleString(lang === "tr" ? "tr-TR" : "en-GB")} · {fmtAgo(now - sel.t, lang)} · {sel.depth.toFixed(0)} km · {sel.src.toUpperCase()}</div>
          </div>
        )}

        <h3 className="mt-3 text-[10.5px] font-semibold uppercase tracking-wider text-muted">{L(lang, "Artçı olasılıkları · önümüzdeki 7 gün", "Aftershock probabilities · next 7 days")}</h3>
        {!af ? <p className="mt-1 text-muted">…</p> : seqs.length === 0
          ? <p className="mt-1 text-muted" data-testid="live-no-seq">{L(lang, "Son 30 günde bölgede M≥5 deprem yok; şu an için artçı tahmini gösterilecek bir dizi yok.", "No M≥5 earthquake in the region in the last 30 days, so there is no sequence to forecast.")}</p>
          : <div className="mt-1 space-y-2" data-testid="live-sequences">{seqs.map((s) => <SeqCard key={s.main.id} s={s} lang={lang} now={now} />)}</div>}

        <h3 className="mt-3 text-[10.5px] font-semibold uppercase tracking-wider text-muted">{L(lang, "Son depremler (M≥3)", "Latest earthquakes (M≥3)")}</h3>
        <ul className="mt-1 divide-y divide-line/40" data-testid="live-list">
          {recent.map((e) => (
            <li key={e.id}>
              <button type="button" className="flex w-full items-center gap-2 py-1 text-left hover:text-ink" onClick={() => set({ sel: e })}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: LIVE_COLORS[ageClass(now - e.t)] }} />
                <span className="num w-9 shrink-0 text-gold">M{fmtM(e.mag, lang)}</span>
                <span className="min-w-0 flex-1 truncate text-ink/85">{placeText(e.place, lang) || "—"}</span>
                <span className="shrink-0 text-[10.5px] text-muted">{fmtAgo(now - e.t, lang)}</span>
              </button>
            </li>))}
        </ul>

        {af && <ModelNotes af={af} lang={lang} />}
        <p className="mt-3 text-[10.5px] text-muted">{L(lang,
          "Bu bir olasılıktır, tahmin değildir: hiçbir yöntem bir sonraki depremin yerini ve zamanını söyleyemez. Veriler otomatik ve sonradan değişebilir; resmî bilgi için AFAD ve Kandilli'yi izleyin.",
          "These are probabilities, not predictions: no method can tell where and when the next earthquake will strike. Data are automatic and may change; follow AFAD and Kandilli for official information.")}</p>
      </div>
    </div>
  );
}

function SeqCard({ s, lang, now }: { s: LiveSequence; lang: "tr" | "en"; now: number }) {
  return (
    <div className="rounded-lg border border-amber/40 bg-abyss/50 p-2" data-testid="live-seq">
      <div className="flex justify-between gap-2"><span className="font-semibold text-gold">M{fmtM(s.main.mag, lang)} · {placeText(s.main.place, lang) || "—"}</span>
        <span className="shrink-0 text-[10.5px] text-muted">{fmtAgo(now - s.main.t, lang)}</span></div>
      <div className="mt-1 grid grid-cols-3 gap-1 text-center">
        {s.probs.map((q) => (
          <div key={q.mt} className="rounded bg-panel-2/60 px-1 py-1">
            <div className="text-[10px] text-muted">M≥{q.mt}</div>
            <div className="num text-[15px] font-semibold text-amber">{pct(q.p, lang, q.p < 0.1 ? 1 : 0)}</div>
          </div>))}
      </div>
      <p className="mt-1 text-[10.5px] text-muted">{s.generic
        ? L(lang, "Dizi çok yeni: Türkiye genel ortalaması kullanılıyor; artçılar geldikçe güncellenir.", "Sequence too young: the Türkiye average is used; it updates as aftershocks arrive.")
        : L(lang, `Şimdiye kadar ${s.nObs} adet M≥4${s.nSmall ? ` ve M≥3 ile birlikte ${s.nSmall}` : ""} artçı sayıldı (toplam ${s.nAfter} kayıt${s.largestAfter ? `, en büyüğü M${fmtM(s.largestAfter, lang)}` : ""}); olasılık bu diziye göre güncellendi.`,
          `${s.nObs} M≥4${s.nSmall ? ` (${s.nSmall} counting M≥3)` : ""} aftershocks so far (${s.nAfter} records${s.largestAfter ? `, largest M${fmtM(s.largestAfter, lang)}` : ""}); probabilities updated for this sequence.`)}
        {" "}{L(lang, `Alan: ${Math.round(s.radiusKm)} km yarıçap.`, `Zone: ${Math.round(s.radiusKm)} km radius.`)}</p>
    </div>
  );
}

function ModelNotes({ af, lang }: { af: any; lang: "tr" | "en" }) {
  const p = af.params;
  const g = (T: number, mt: number) => af.test.groups.find((x: any) => x.T === T && x.mt === mt);
  return (
    <details className="group mt-3 rounded-lg border border-line/60 bg-abyss/40 p-2" data-testid="live-model">
      <summary className="cursor-pointer list-none text-[10.5px] font-semibold uppercase tracking-wider text-muted">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90">▸</span>{L(lang, "Model nasıl test edildi", "How the model was tested")}</summary>
      <p className="mt-1.5 text-[11px] text-ink/80">{L(lang,
        `Reasenberg–Jones artçı modeli; USGS'nin kullandığı Bayesçi güncelleme ile her dizi kendi artçılarına göre düzeltilir. Türkiye'deki ${af.n_sequences} dizide (M≥5 ana şok, 1990–2026) kalibre edildi: b=${p.b.toFixed(2)}, p=${p.p.toFixed(2)}, c=${p.c.toFixed(2)} gün.`,
        `Reasenberg–Jones aftershock model with the Bayesian update used by the USGS, so each sequence is adjusted to its own aftershocks. Calibrated on ${af.n_sequences} Türkiye sequences (M≥5 mainshocks, 1990–2026): b=${p.b.toFixed(2)}, p=${p.p.toFixed(2)}, c=${p.c.toFixed(2)} days.`)}</p>
      <p className="mt-1.5 text-[11px] text-ink/80">{L(lang, "Geriye dönük test: her dizi yalnızca kendisinden önceki dizilerle kalibre edilen modelle tahmin edildi.", "Back-test: each sequence was forecast with a model calibrated only on earlier sequences.")}</p>
      <table className="num mt-1 w-full text-[10.5px]">
        <thead><tr className="text-muted"><th className="text-left font-normal">{L(lang, "Pencere", "Window")}</th><th className="font-normal">{L(lang, "Beklenen", "Expected")}</th><th className="font-normal">{L(lang, "Gözlenen", "Observed")}</th><th className="font-normal">BSS</th></tr></thead>
        <tbody>
          {[[1, 4], [1, 5], [7, 4], [7, 5]].map(([T, mt]) => { const r = g(T, mt); if (!r) return null; return (
            <tr key={`${T}-${mt}`} className="border-t border-line/30">
              <td className="py-0.5 text-left">{L(lang, `${T}. günden sonra 7 gün, M≥${mt}`, `7 d after day ${T}, M≥${mt}`)}</td>
              <td className="text-center">{r.p_bayes.expected.toFixed(1)}</td>
              <td className="text-center">{r.observed}/{r.n}</td>
              <td className="text-center">{r.p_bayes.bss.toFixed(2)}</td>
            </tr>); })}
        </tbody>
      </table>
      <p className="mt-1 text-[10.5px] text-muted">{L(lang,
        "Beklenen: en az bir deprem olması beklenen dizi sayısı (olasılıkların toplamı). BSS > 0: diziye bakmadan verilen ortalama sıklıktan daha iyi.",
        "Expected: number of sequences expected to have at least one event (sum of probabilities). BSS > 0: better than the plain average frequency.")}</p>
      {p.b_low != null && (() => { const q = af.test.quiet?.find((x: any) => x.T === 1.625 && x.mt === 5); return (
        <p className="mt-1.5 text-[11px] text-ink/80" data-testid="live-small">{L(lang,
          `Güncelleme M≥3 artçıları da sayar (yarım ağırlıkla). Böylece M≥4 gelmeyen ama küçük artçısı süren bir dizi, olasılığı hemen dibe çekmez. Büyük depremlerden (M≥6,5) sonraki bir yıl ve 300 km içinde katalog küçük depremleri kaçırdığı için orada yalnızca M≥4 sayılır.${q ? ` İlk 39 saatte M≥4 görmeyen ${q.n} geçmiş dizide sonraki 7 günde ${q.observed} kez M≥5 oldu; yeni model ${q.p_bayes.expected.toFixed(1)}, eski model ${q.p_bayes_m4.expected.toFixed(1)} bekliyordu.` : ""}`,
          `The update also counts M≥3 aftershocks (at half weight), so a sequence with no M≥4 but ongoing small aftershocks is not pushed straight to the floor. Within a year and 300 km of an M≥6.5 the catalog misses small events, so there only M≥4 is counted.${q ? ` Of ${q.n} past sequences with no M≥4 in the first 39 hours, ${q.observed} had an M≥5 in the next 7 days; the new model expected ${q.p_bayes.expected.toFixed(1)}, the old one ${q.p_bayes_m4.expected.toFixed(1)}.` : ""}`)}</p>); })()}
      <h4 className="mt-2 text-[10.5px] text-muted">{L(lang, "Büyük depremlerde 1. günden sonraki 7 gün, M≥5", "Large past events: 7 days after day 1, M≥5")}</h4>
      <table className="num mt-0.5 w-full text-[10.5px]" data-testid="live-examples">
        <tbody>
          {af.examples.slice(0, 8).map((e: any) => (
            <tr key={e.id} className="border-t border-line/30">
              <td className="py-0.5 text-left">{e.date.slice(0, 4)} M{fmtM(e.mag, lang)}</td>
              <td className="max-w-[110px] truncate text-left text-ink/75">{e.place}</td>
              <td className="text-right text-amber">{pct(e.p5_day1, lang, 0)}</td>
              <td className="text-right">{e.obs5_day1 > 0 ? L(lang, `${e.obs5_day1} oldu`, `${e.obs5_day1} hit`) : L(lang, "olmadı", "none")}</td>
            </tr>))}
        </tbody>
      </table>
    </details>
  );
}
