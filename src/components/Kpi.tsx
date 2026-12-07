// Tarjetas de KPI (número grande + etiqueta + contexto), compartidas por
// Resumen y Tests.
import type { ReactNode } from "react";
import type { Tone } from "../lib/kpis";

export function Section({
  title,
  hint,
  children,
  cols = 4,
}: {
  title: string;
  hint: string;
  children: ReactNode;
  cols?: 4 | 5;
}) {
  return (
    <section>
      <div className="flex items-baseline gap-2 mb-2">
        <h2 className="text-sm font-semibold text-slate-300">{title}</h2>
        <span className="text-xs text-slate-500">{hint}</span>
      </div>
      <div className={`grid grid-cols-2 gap-3 ${cols === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>{children}</div>
    </section>
  );
}

const TONES: Record<Tone, { value: string; border: string; icon: string; label: string }> = {
  good: { value: "text-emerald-300", border: "border-emerald-800/60", icon: "✓", label: "bien" },
  warn: { value: "text-amber-300", border: "border-amber-700/60", icon: "!", label: "atención" },
  bad: { value: "text-rose-300", border: "border-rose-800/70", icon: "✕", label: "alerta" },
  neutral: { value: "text-slate-100", border: "border-slate-800", icon: "", label: "" },
};

export function Tile({
  label,
  value,
  context,
  tone,
  help,
  onClick,
  active,
}: {
  label: string;
  value: string;
  context: string;
  tone: Tone;
  help?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  const t = TONES[tone];
  const Box = onClick ? "button" : "div";
  return (
    <Box
      onClick={onClick}
      className={`bg-slate-900 border rounded-xl p-4 text-left ${t.border} ${
        onClick ? "cursor-pointer hover:bg-slate-800/70 transition-colors" : ""
      } ${active ? "ring-1 ring-slate-500" : ""}`}
      title={help}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-400">{label}</span>
        {t.icon && (
          <span className={`text-xs font-bold ${t.value}`} aria-label={t.label}>
            {t.icon}
          </span>
        )}
      </div>
      <div className={`mt-1 font-semibold tabular-nums ${value.length > 12 ? "text-base" : "text-3xl"} ${t.value}`}>
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500">
        {context}
        {onClick && <span className="text-slate-400"> · ver ▸</span>}
      </div>
    </Box>
  );
}
