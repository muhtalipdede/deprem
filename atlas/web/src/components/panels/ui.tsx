"use client";
import { useState, type ReactNode } from "react";

export function Section({ title, children, defaultOpen = true, badge, testId }: { title: string; children: ReactNode; defaultOpen?: boolean; badge?: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-line/70">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid={testId}
        className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.14em] text-muted hover:text-ink">
        <span className="flex items-center gap-2">{title}{badge}</span>
        <span className={`text-[10px] transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
      </button>
      <div className={open ? "space-y-3 px-4 pb-4" : "hidden"}>{children}</div>
    </section>
  );
}

export function Slider({ label, value, min, max, step, onChange, format, onCommit, testId, hint }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void;
  format?: (v: number) => string; onCommit?: (v: number) => void; testId?: string; hint?: string;
}) {
  return (
    <label className="block" title={hint}>
      <div className="mb-0.5 flex items-baseline justify-between gap-2 text-[12px]">
        <span className="text-ink/85">{label}</span>
        <span className="num text-[11px] text-amber">{format ? format(value) : value}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))} />
    </label>
  );
}

export function RangePair({ label, lo, hi, min, max, step, onChange, onCommit, format }: {
  label: string; lo: number; hi: number; min: number; max: number; step: number; onChange: (lo: number, hi: number) => void;
  onCommit?: () => void; format?: (v: number) => string;
}) {
  const f = format ?? ((v: number) => String(v));
  return (
    <div>
      <div className="mb-0.5 flex items-baseline justify-between text-[12px]">
        <span className="text-ink/85">{label}</span>
        <span className="num text-[11px] text-amber">{f(lo)} – {f(hi)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input type="range" min={min} max={max} step={step} value={lo} aria-label={`${label} min`}
          onChange={(e) => onChange(Math.min(Number(e.target.value), hi), hi)} onPointerUp={onCommit} />
        <input type="range" min={min} max={max} step={step} value={hi} aria-label={`${label} max`}
          onChange={(e) => onChange(lo, Math.max(Number(e.target.value), lo))} onPointerUp={onCommit} />
      </div>
    </div>
  );
}

export function Toggle({ label, checked, onChange, swatch, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; swatch?: string; testId?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5 text-[12px] text-ink/85 hover:text-ink">
      <span className="flex items-center gap-2">
        {swatch && <span className="inline-block h-2 w-2 rounded-full" style={{ background: swatch }} />}
        {label}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId}
        className="h-3.5 w-3.5 accent-[#f6a93b]" />
    </label>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, testId }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId?: string;
}) {
  return (
    <div className="flex rounded-md border border-line bg-abyss/60 p-0.5" data-testid={testId}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" onClick={() => onChange(o.value)}
          className={`flex-1 rounded px-1.5 py-1 text-[11px] transition ${value === o.value ? "bg-panel-2 text-amber shadow-inner" : "text-muted hover:text-ink"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="block text-[12px]">
      <span className="mb-1 block text-ink/85">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}
        className="w-full rounded-md border border-line bg-abyss/70 px-2 py-1.5 text-[12px] text-ink outline-none focus:border-amber/60">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Button({ children, onClick, variant = "ghost", disabled, title, testId, className = "" }: {
  children: ReactNode; onClick?: () => void; variant?: "ghost" | "primary" | "subtle"; disabled?: boolean; title?: string; testId?: string; className?: string;
}) {
  const v = variant === "primary" ? "bg-amber/90 text-abyss hover:bg-amber font-semibold" :
    variant === "subtle" ? "bg-panel-2 text-ink hover:bg-line" : "border border-line text-ink/85 hover:border-amber/50 hover:text-ink";
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} data-testid={testId}
      className={`rounded-md px-2.5 py-1.5 text-[12px] transition disabled:cursor-not-allowed disabled:opacity-40 ${v} ${className}`}>
      {children}
    </button>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "measured" | "inferred" | "visual" }) {
  const dot = tone === "measured" ? "#9fd4ff" : tone === "inferred" ? "#f6a93b" : tone === "visual" ? "#8091ab" : undefined;
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] text-[12px]">
      <span className="flex items-center gap-1.5 text-muted">{dot && <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: dot }} />}{label}</span>
      <span className="num text-right text-ink">{value}</span>
    </div>
  );
}
