// Carga por persona (ver lib/personLoad.ts): puntos asignados en el sprint
// contra lo que cada uno puede hacer según su ritmo de los últimos sprints.
import { useState } from "react";
import type { PersonLoadRow } from "../lib/personLoad";
import { lowerIsBetter, type Tone } from "../lib/kpis";
import { ItemRow } from "./Metrics";

const fmt = (n: number, dec = 0) =>
  n.toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec });

const TONE_TEXT: Record<Tone, string> = {
  good: "text-emerald-300",
  warn: "text-amber-300",
  bad: "text-rose-300",
  neutral: "text-slate-300",
};
const TONE_BAR: Record<Tone, string> = {
  good: "bg-emerald-500/70",
  warn: "bg-amber-500/70",
  bad: "bg-rose-500/70",
  neutral: "bg-slate-500/70",
};
const ICON: Record<Tone, string> = { good: "✓", warn: "!", bad: "✕", neutral: "" };

export function PersonLoadPanel({
  rows,
  reference,
  onOpen,
}: {
  rows: PersonLoadRow[];
  /** Sprints de los que sale el ritmo, p. ej. "5.26.09 a 5.26.11" */
  reference: string;
  onOpen: (id: number) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section>
      <div className="flex items-baseline gap-2 mb-2">
        <h2 className="text-sm font-semibold text-slate-300">Carga por persona</h2>
        <span className="text-xs text-slate-500">US y Bugs con puntos, cualquier Compromiso</span>
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">No hay puntos asignados en el sprint.</p>
        ) : (
          <>
            <div className="grid grid-cols-[12rem_5rem_4rem_5rem_5rem_1fr] gap-3 text-xs text-slate-500 pb-2 border-b border-slate-800">
              <span>Persona</span>
              <span className="text-right" title="Puntos completados por día disponible en los sprints de referencia">
                Ritmo
              </span>
              <span className="text-right" title="Días disponibles en este sprint según Capacity">
                Días
              </span>
              <span className="text-right" title="Ritmo × días disponibles">
                Puede
              </span>
              <span className="text-right">Asignado</span>
              <span>Carga</span>
            </div>
            <ul>
              {rows.map((r) => {
                const tone: Tone = r.load == null ? "neutral" : lowerIsBetter(Math.round(r.load * 100), 100, 125);
                const isOpen = open === r.name;
                return (
                  <li key={r.name} className="border-b border-slate-800/60 last:border-0">
                    <button
                      onClick={() => setOpen(isOpen ? null : r.name)}
                      className="w-full grid grid-cols-[12rem_5rem_4rem_5rem_5rem_1fr] gap-3 items-center py-2 text-sm text-left hover:bg-slate-800/50 rounded"
                      title={
                        r.rate == null
                          ? "Sin ritmo: no hay sprints de referencia con Capacity"
                          : r.teamRate
                            ? "Sin historial propio: se usa el ritmo del equipo"
                            : `${fmt(r.pastPoints)} pts en ${fmt(r.pastDays)} días disponibles (${reference})`
                      }
                    >
                      <span className="truncate text-slate-200">
                        {isOpen ? "▾" : "▸"} {r.name}
                      </span>
                      <span className="text-right tabular-nums text-slate-300">
                        {r.rate == null ? "—" : fmt(r.rate, 2)}
                        {r.teamRate && <span className="text-slate-500">*</span>}
                      </span>
                      <span className="text-right tabular-nums text-slate-400">{r.days == null ? "—" : fmt(r.days)}</span>
                      <span className="text-right tabular-nums text-slate-300">
                        {r.canDo == null ? "—" : `≈ ${fmt(r.canDo)}`}
                      </span>
                      <span className="text-right tabular-nums text-slate-200">
                        {fmt(r.assigned)}
                        {r.done > 0 && <span className="text-slate-500 text-xs"> ({fmt(r.done)} ✓)</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden relative">
                          {r.load != null && (
                            <span
                              className={`absolute inset-y-0 left-0 rounded-full ${TONE_BAR[tone]}`}
                              style={{ width: `${Math.min(100, (r.load / 2) * 100)}%` }}
                            />
                          )}
                          {/* marca del 100 % (la barra llega hasta 200 %) */}
                          <span className="absolute inset-y-0 left-1/2 w-px bg-slate-400/60" />
                        </span>
                        <span className={`w-16 text-right tabular-nums font-semibold ${TONE_TEXT[tone]}`}>
                          {r.load == null ? (r.days == null ? "sin Capacity" : "—") : `${Math.round(r.load * 100)} %`}
                          {ICON[tone] && <span className="ml-1 text-xs">{ICON[tone]}</span>}
                        </span>
                      </span>
                    </button>
                    {isOpen && (
                      <ul className="pb-2 pl-5 space-y-0.5">
                        {r.items.length === 0 && <li className="text-xs text-slate-500">Sin puntos asignados.</li>}
                        {r.items.map((it) => (
                          <li key={it.id}>
                            <button
                              onClick={() => onOpen(it.id)}
                              title="Abrir en Azure DevOps"
                              className="w-full flex items-center gap-3 text-left rounded-lg px-2 py-1 hover:bg-slate-800"
                            >
                              <div className="flex-1 min-w-0">
                                <ItemRow item={it} />
                              </div>
                              <span className="text-xs text-slate-400 shrink-0">{it.state}</span>
                              <span className="text-xs text-slate-300 shrink-0 w-12 text-right tabular-nums">
                                {fmt(it.storyPoints ?? 0)} pts
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-slate-500">
              Ritmo = puntos completados (Ready for test en adelante) por día disponible, en {reference}. Puede = ritmo ×
              días disponibles este sprint (Capacity, sin feriados ni ausencias). Carga = asignado ÷ puede: verde hasta
              100 %, ámbar hasta 125 %, rojo arriba. * sin historial propio, usa el ritmo del equipo. La barra llega a 200
              %; la línea marca el 100 %.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
