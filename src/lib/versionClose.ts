// Cierre de la versión: durante la regresión, todo lo de la versión que llegó a
// Ready for test tiene que terminar en Closed (Ready for test → Testing →
// To merge → Merge → Closed). Cuenta en qué etapa está cada US / Bug.
import type { WorkItem } from "../types";

export type CloseStage = "readyForTest" | "testing" | "toMerge" | "merge" | "closed";

export const STAGES: { key: CloseStage; label: string }[] = [
  { key: "readyForTest", label: "Ready for test" },
  { key: "testing", label: "Testing" },
  { key: "toMerge", label: "To merge" },
  { key: "merge", label: "Merge" },
  { key: "closed", label: "Closed" },
];

const STAGE_OF: Record<string, CloseStage> = {
  "ready for test": "readyForTest",
  testing: "testing",
  "to merge": "toMerge",
  merge: "merge",
  closed: "closed",
  resolved: "closed",
  done: "closed",
};

/** Etapa de cierre del item; null si todavía no llegó a Ready for test */
export const closeStage = (it: WorkItem): CloseStage | null =>
  STAGE_OF[(it.state ?? "").trim().toLowerCase()] ?? null;

const isRemoved = (it: WorkItem) => (it.state ?? "").trim().toLowerCase() === "removed";

export interface VersionClose {
  /** Items que llegaron a Ready for test (o más): lo que hay que cerrar */
  total: number;
  closed: number;
  /** Items por etapa */
  byStage: Record<CloseStage, WorkItem[]>;
  /** Lo que falta cerrar (Ready for test, Testing, To merge, Merge), en el orden del flujo */
  pending: WorkItem[];
  /** De la versión pero todavía en desarrollo: no entran en la cuenta */
  notReady: WorkItem[];
}

export function versionClose(items: WorkItem[]): VersionClose {
  const byStage: Record<CloseStage, WorkItem[]> = {
    readyForTest: [],
    testing: [],
    toMerge: [],
    merge: [],
    closed: [],
  };
  const notReady: WorkItem[] = [];
  for (const it of items) {
    if (isRemoved(it)) continue;
    const st = closeStage(it);
    if (st) byStage[st].push(it);
    else notReady.push(it);
  }
  const pending = [...byStage.readyForTest, ...byStage.testing, ...byStage.toMerge, ...byStage.merge];
  return {
    total: pending.length + byStage.closed.length,
    closed: byStage.closed.length,
    byStage,
    pending,
    notReady,
  };
}

/** "5.26.11" a partir del nombre de un plan o de un IterationPath */
export function versionOf(text: string | undefined): string | null {
  const m = text?.match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}
