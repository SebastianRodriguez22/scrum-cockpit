// Cierre de la versión: qué falta cerrar de la versión que se está regresionando
// (lo que llegó a Ready for test tiene que terminar en Closed). Ver lib/versionClose.ts.
import { useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useStore } from "../store/useStore";
import type { WorkItem } from "../types";
import { isFlowItem } from "../lib/kpis";
import { lastPathSegment } from "../lib/format";
import { STAGES, versionClose, versionOf, type CloseStage } from "../lib/versionClose";
import { Section, Tile } from "../components/Kpi";
import { ItemRow } from "./Metrics";

type ListKind = CloseStage | "pending" | "notReady" | "merging";

const pct = (n: number) => `${Math.round(n * 100)} %`;
const first = (name?: string) => name?.split(" ")[0] ?? "—";

const STAGE_CLS: Record<CloseStage, string> = {
  readyForTest: "bg-slate-500",
  testing: "bg-sky-500",
  toMerge: "bg-indigo-400",
  merge: "bg-violet-500",
  closed: "bg-emerald-500",
};

/** `version`: "5.26.11" (sale del plan elegido arriba) */
export default function VersionClosePanel({ version }: { version: string }) {
  const allItems = useStore((s) => s.items);
  const config = useStore((s) => s.config);
  const [list, setList] = useState<ListKind | null>(null);

  const { path, items } = useMemo(() => {
    const out: WorkItem[] = [];
    let p: string | null = null;
    for (const it of Object.values(allItems)) {
      if (!it.iterationPath || !isFlowItem(it)) continue;
      if (versionOf(lastPathSegment(it.iterationPath)) !== version) continue;
      p ??= it.iterationPath;
      out.push(it);
    }
    return { path: p, items: out };
  }, [allItems, version]);
  const vc = useMemo(() => versionClose(items), [items]);

  const openItem = (id: number) => {
    if (config) void openUrl(`https://dev.azure.com/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/_workitems/edit/${id}`);
  };
  const toggle = (k: ListKind) => setList((v) => (v === k ? null : k));

  const header = (
    <div className="flex items-baseline gap-2">
      <h2 className="text-base font-semibold text-slate-200">Cierre de la versión {version}</h2>
      <span className="text-xs text-slate-500">
        durante la regresión, todo lo que llegó a Ready for test tiene que terminar en Closed
      </span>
    </div>
  );

  if (!path) {
    return (
      <div className="space-y-2 border-t border-slate-800 pt-5">
        {header}
        <p className="text-sm text-slate-500">No hay US ni Bugs cargados del sprint {version}.</p>
      </div>
    );
  }

  const pendingCount = vc.pending.length;
  const closedPct = vc.total ? vc.closed / vc.total : null;
  const listed =
    list === "pending"
      ? vc.pending
      : list === "notReady"
        ? vc.notReady
        : list === "merging"
          ? [...vc.byStage.toMerge, ...vc.byStage.merge]
          : list
            ? vc.byStage[list]
            : [];
  const listTitle =
    list === "pending"
      ? "Falta cerrar"
      : list === "notReady"
        ? "Todavía en desarrollo (no cuentan)"
        : list === "merging"
          ? "Por mergear / en Merge"
          : STAGES.find((s) => s.key === list)?.label ?? "";

  return (
    <div className="space-y-4 border-t border-slate-800 pt-5">
      {header}

      <Section title="Avance" hint={`${vc.total} US / Bugs de ${lastPathSegment(path)} llegaron a Ready for test`} cols={5}>
        <Tile
          label="Cerrado"
          value={closedPct == null ? "—" : pct(closedPct)}
          tone={closedPct == null ? "neutral" : closedPct >= 1 ? "good" : "neutral"}
          context={`${vc.closed} de ${vc.total} en Closed`}
          onClick={vc.closed ? () => toggle("closed") : undefined}
          active={list === "closed"}
        />
        <Tile
          label="Falta cerrar"
          value={String(pendingCount)}
          tone={pendingCount ? "warn" : "good"}
          context={pendingCount ? "en Ready for test, Testing o To merge" : "nada pendiente de QA"}
          onClick={pendingCount ? () => toggle("pending") : undefined}
          active={list === "pending"}
        />
        <Tile
          label="Sin tomar"
          value={String(vc.byStage.readyForTest.length)}
          tone="neutral"
          context="en Ready for test"
          onClick={vc.byStage.readyForTest.length ? () => toggle("readyForTest") : undefined}
          active={list === "readyForTest"}
        />
        <Tile
          label="En Testing"
          value={String(vc.byStage.testing.length)}
          tone="neutral"
          context="probándose"
          onClick={vc.byStage.testing.length ? () => toggle("testing") : undefined}
          active={list === "testing"}
        />
        <Tile
          label="Por mergear / en Merge"
          value={String(vc.byStage.toMerge.length + vc.byStage.merge.length)}
          tone="neutral"
          context={`${vc.byStage.toMerge.length} To merge · ${vc.byStage.merge.length} Merge`}
          onClick={
            vc.byStage.toMerge.length || vc.byStage.merge.length
              ? () => toggle("merging")
              : undefined
          }
          active={list === "merging"}
        />
      </Section>

      {vc.total > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="flex h-3 gap-0.5 rounded overflow-hidden">
            {STAGES.filter((s) => vc.byStage[s.key].length > 0).map((s) => (
              <button
                key={s.key}
                className={`${STAGE_CLS[s.key]} hover:opacity-80`}
                style={{ flex: vc.byStage[s.key].length }}
                title={`${vc.byStage[s.key].length} en ${s.label}`}
                onClick={() => toggle(s.key)}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-3 mt-3 text-[11px] text-slate-500">
            {STAGES.map((s) => (
              <button key={s.key} onClick={() => toggle(s.key)} className="flex items-center gap-1 hover:text-slate-300">
                <span className={`inline-block w-2 h-2 rounded-sm ${STAGE_CLS[s.key]}`} />
                {s.label} {vc.byStage[s.key].length}
              </button>
            ))}
            {vc.notReady.length > 0 && (
              <button onClick={() => toggle("notReady")} className="ml-auto hover:text-slate-300">
                + {vc.notReady.length} todavía en desarrollo (no cuentan) ▸
              </button>
            )}
          </div>
        </div>
      )}

      {list && listed.length > 0 && (
        <div className="bg-slate-900 border border-slate-700 rounded-xl p-4">
          <div className="flex items-center mb-2">
            <h3 className="text-sm font-semibold text-slate-300">
              {listTitle} · {listed.length} · click para abrir en Azure DevOps
            </h3>
            <button onClick={() => setList(null)} className="ml-auto text-xs text-slate-500 hover:text-slate-300">
              cerrar ✕
            </button>
          </div>
          <ul className="space-y-0.5">
            {listed.map((it) => (
              <li key={it.id}>
                <button
                  onClick={() => openItem(it.id)}
                  className="w-full grid grid-cols-[1fr_7rem_6rem] gap-x-3 items-center text-left rounded-lg px-2 py-1 text-xs hover:bg-slate-800"
                >
                  <div className="min-w-0">
                    <ItemRow item={it} />
                  </div>
                  <span className="text-slate-400 truncate">{it.state}</span>
                  <span className="text-slate-500 truncate" title={it.assignedTo}>
                    {it.assignedTo ? first(it.assignedTo) : "sin asignar"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
