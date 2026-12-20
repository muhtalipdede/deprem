"use client";
import { useState } from "react";
import { fmtNum, useT } from "@/lib/i18n";
import { useAtlas } from "@/lib/store";

export function Disclaimer() {
  const t = useT();
  const lang = useAtlas((s) => s.lang);
  const text = useAtlas((s) => s.manifest?.disclaimer?.[s.lang]);
  const [open, setOpen] = useState(true);
  return (
    <div className="pointer-events-auto max-w-[520px] rounded-lg border border-line/80 bg-panel/90 px-3 py-2 text-[11px] leading-snug text-muted backdrop-blur" data-testid="disclaimer">
      <button type="button" className="flex w-full items-center justify-between text-left text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink/80" onClick={() => setOpen(!open)}>
        <span>⚠ {t("disclaimerTitle")}</span><span>{open ? "–" : "+"}</span></button>
      {open && <p className="mt-1">{text ?? (lang === "tr"
        ? "Hiposantrlar belirsizlik içeren gözlemlerdir. Yoğunluk hacimleri istatistiksel yeniden yapılandırmalardır; doğrulanmış fay geometrisi değildir. Bu uygulama deprem tahmini yapmaz."
        : "Hypocentres are observations with uncertainty. Density volumes are statistical reconstructions, not confirmed fault geometry. This application does not predict earthquakes.")}</p>}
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
      <div className="rounded bg-abyss/70 px-2 py-1">
        <span className="text-ink/85">{t("verticalScale")}:</span> <span className="num text-amber">×{exag}</span>
        <span className="ml-2">{exag === 1 ? (lang === "tr" ? "gerçek ölçek" : "true scale") : (lang === "tr" ? "yalnızca görsel" : "visual only")}</span>
      </div>
      <div className="rounded bg-abyss/70 px-2 py-1"><span className="text-ink/85">{t("horizontalScale")}:</span> {lang === "tr" ? "sahnedeki ölçek çubuğu (km, TR-LCC)" : "see in-scene bar (km, TR-LCC)"}</div>
      {pts && total > pts.n && <div className="rounded bg-abyss/70 px-2 py-1 num">{t("loading")} {fmtNum(pts.n, lang)} / {fmtNum(total, lang)}</div>}
      {status.state === "running" && <div className="rounded bg-abyss/70 px-2 py-1 text-amber">{t("computing")} {Math.round(status.progress * 100)}%</div>}
    </div>
  );
}
