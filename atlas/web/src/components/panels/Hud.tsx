"use client";
import { useState } from "react";
import { fmtNum, useT } from "@/lib/i18n";
import { useAtlas } from "@/lib/store";

export function Disclaimer() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const text = useAtlas((s) => s.manifest?.disclaimer?.[s.lang]);
  const [open, setOpen] = useState(false);
  return (
    <div className={`pointer-events-auto rounded-lg border border-line/80 bg-panel/90 text-[11px] leading-snug text-muted backdrop-blur ${open ? "max-w-[520px] px-3 py-2" : "px-2 py-1"}`} data-testid="disclaimer">
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink/75" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>⚠ {t("disclaimerTitle")}</span><span>{open ? "–" : "+"}</span></button>
      {/* kept in the DOM when collapsed: the statement is always part of the page */}
      <p className={open ? "mt-1" : "sr-only"}>{text ?? (lang === "tr"
        ? "Hiposantrlar belirsizlik içeren gözlemlerdir. Yoğunluk hacimleri istatistiksel yeniden yapılandırmalardır; doğrulanmış fay geometrisi değildir. Bu uygulama deprem tahmini yapmaz."
        : "Hypocentres are observations with uncertainty. Density volumes are statistical reconstructions, not confirmed fault geometry. This application does not predict earthquakes.")}</p>
    </div>
  );
}

export function ScaleHud() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const exag = useAtlas((s) => s.exaggeration);
  const status = useAtlas((s) => s.reconStatus);
  const pts = useAtlas((s) => s.points);
  const total = useAtlas((s) => s.pointsTotal);
  return (
    <div className="pointer-events-none flex flex-col items-end gap-1 text-right text-[11px] text-muted" data-testid="scale-hud">
      <div className="rounded bg-abyss/70 px-2 py-0.5" title={lang === "tr" ? "Yatay ölçek: sahnedeki ölçek çubuğu (km, TR-LCC)" : "Horizontal scale: in-scene bar (km, TR-LCC)"}>
        <span className="text-ink/80">{t("verticalScale")}</span> <span className="num text-amber">×{exag}</span>
        <span className="ml-1.5">{exag === 1 ? (lang === "tr" ? "gerçek ölçek" : "true scale") : (lang === "tr" ? "yalnızca görsel" : "visual only")}</span>
      </div>
      {pts && total > pts.n && <div className="rounded bg-abyss/70 px-2 py-1 num">{t("loading")} {fmtNum(pts.n, lang)} / {fmtNum(total, lang)}</div>}
      {status.state === "running" && <div className="rounded bg-abyss/70 px-2 py-1 text-amber">{t("computing")} {Math.round(status.progress * 100)}%</div>}
    </div>
  );
}
