// Detalle del cumplimiento del sprint anterior: qué se cumplió, qué no y por
// qué (arrastrado a otro sprint, On hold, sin terminar al cierre).
import type { FulfillmentItem } from "../lib/kpis";
import { lastPathSegment } from "../lib/format";
import { ItemRow } from "./Metrics";

const fmt = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 });
const sprintName = (path: string | null | undefined) => (path ? lastPathSegment(path).replace(/^Release\s+/i, "") : "—");

function reason(d: FulfillmentItem, sprintLabel: string): { text: string; tone: string } {
  const state = d.stateAtFinish ?? "sin estado";
  const moved = d.pathAtFinish && sprintName(d.pathAtFinish) !== sprintName(sprintLabel);
  if (d.delivered)
    return {
      text: `${state} al cierre${moved ? ` · movido a ${sprintName(d.pathAtFinish)}` : ""}`,
      tone: "text-emerald-300",
    };
  if (d.carried) return { text: `arrastrado a ${sprintName(d.pathAtFinish)} (${state})`, tone: "text-amber-300" };
  if (/on hold/i.test(state)) return { text: "On hold al cierre", tone: "text-rose-300" };
  return { text: `${state} al cierre`, tone: "text-rose-300" };
}

export function FulfillmentDetail({
  sprintLabel,
  detail,
  onOpen,
  onClose,
}: {
  sprintLabel: string;
  detail: FulfillmentItem[];
  onOpen: (id: number) => void;
  onClose: () => void;
}) {
  const byValue = (a: FulfillmentItem, b: FulfillmentItem) => b.value - a.value || a.item.id - b.item.id;
  const missed = detail.filter((d) => !d.delivered).sort(byValue);
  const done = detail.filter((d) => d.delivered).sort(byValue);
  const sum = (xs: FulfillmentItem[]) => xs.reduce((s, d) => s + d.value, 0);
  const carried = missed.filter((d) => d.carried);

  const group = (title: string, xs: FulfillmentItem[], color: string) =>
    xs.length > 0 && (
      <div>
        <h4 className={`text-xs font-semibold mb-1 ${color}`}>
          {title} · {xs.length} items · {fmt(sum(xs))} pts
        </h4>
        <ul className="space-y-0.5">
          {xs.map((d) => {
            const r = reason(d, sprintLabel);
            return (
              <li key={d.item.id}>
                <button
                  onClick={() => onOpen(d.item.id)}
                  title={`Abrir en Azure DevOps · hoy: ${d.item.state} en ${sprintName(d.item.iterationPath)}`}
                  className="w-full flex items-center gap-3 text-left rounded-lg px-2 py-1 hover:bg-slate-800"
                >
                  <div className="flex-1 min-w-0">
                    <ItemRow item={d.item} />
                  </div>
                  <span className={`text-xs shrink-0 w-56 text-right truncate ${r.tone}`}>{r.text}</span>
                  <span className="text-xs text-slate-500 shrink-0 w-40 text-right truncate">
                    hoy: {d.item.state} · {sprintName(d.item.iterationPath)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-xl p-4 space-y-3">
      <div className="flex items-center">
        <h3 className="text-sm font-semibold text-slate-300">
          Cumplimiento · {sprintLabel}
          <span className="ml-2 text-xs font-normal text-slate-500">
            Mandatorio en la planning · {carried.length > 0 && `${carried.length} arrastrados (${fmt(sum(carried))} pts) · `}
            estado al cierre del sprint
          </span>
        </h3>
        <button onClick={onClose} className="ml-auto text-xs text-slate-500 hover:text-slate-300">
          cerrar ✕
        </button>
      </div>
      {group("No cumplido", missed, "text-rose-300")}
      {group("Cumplido", done, "text-emerald-300")}
    </div>
  );
}
