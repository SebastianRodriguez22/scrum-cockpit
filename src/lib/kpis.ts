// Cálculos de la pestaña Resumen (KPIs del sprint). Funciones puras, sobre los
// items del store y el historial de cambios de cada item.
import type { WorkItemUpdate } from "./azureDevOps";
import { stateAt, workingDays } from "./burndown";
import { isCommitmentField, stateTimeline, updateDate } from "./leadTime";
import { cutoffEndMs } from "./unplanned";
import { DONE_STATES, isDone } from "./workItemStatus";
import type { WorkItem } from "../types";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Estados en los que el trabajo todavía no arrancó */
export const NOT_STARTED_STATES = new Set(
  ["New", "To Do", "Approved", "Proposed", "Ready", "Product definition"].map(norm),
);
/** Estados que no cuentan como trabajo en curso (pausado o sacado) */
export const PAUSED_STATES = new Set(["On hold", "Removed"].map(norm));

/**
 * En curso: arrancado y sin terminar (Active, In Progress, Bug fixing, Block,
 * Devuelto…). No cuenta lo pausado (On hold) ni lo que no empezó (New, Ready).
 */
export function isInProgress(it: WorkItem): boolean {
  const s = norm(it.state);
  return s !== "" && !isDone(it) && !NOT_STARTED_STATES.has(s) && !PAUSED_STATES.has(s);
}

export const isMandatory = (it: WorkItem) => norm(it.commitment) === "mandatorio";
/** US y Bugs (lo que se mira en el flujo; las Tasks no) */
export const isFlowItem = (it: WorkItem) => ["user story", "product backlog item", "bug"].includes(norm(it.type));

const pad = (n: number) => String(n).padStart(2, "0");
export const toDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Avance del sprint en días hábiles (sin feriados del equipo) */
export function sprintProgress(
  startDay: string,
  finishDay: string,
  now: number,
  daysOff?: Set<string>,
): { total: number; elapsed: number; left: number; fraction: number } {
  const days = workingDays(startDay, finishDay, daysOff);
  const today = toDay(now);
  const elapsed = days.filter((d) => d <= today).length;
  return {
    total: days.length,
    elapsed,
    left: days.length - elapsed,
    fraction: days.length ? elapsed / days.length : 0,
  };
}

/** Días hábiles completos entre dos instantes (sin contar el día de inicio) */
export function workingDaysSince(fromMs: number, now: number, daysOff?: Set<string>): number {
  const from = toDay(fromMs);
  const to = toDay(now);
  if (from >= to) return 0;
  // workingDays incluye siempre el primer día: se descuenta
  return Math.max(0, workingDays(from, to, daysOff).length - 1);
}

/** Último cambio de estado del item (ms), o su creación si nunca cambió */
export function lastStateChangeMs(updates: WorkItemUpdate[], createdDate: string): number {
  const tl = stateTimeline(updates);
  const last = tl.length ? tl[tl.length - 1].date : createdDate;
  return new Date(last).getTime();
}

/** Bugs devueltos: esperan a que alguien los retome, no cuentan como estancados */
const isReturnedBug = (it: WorkItem) => norm(it.type) === "bug" && norm(it.state) === "devuelto";

/**
 * Items en curso que llevan más de `limit` días hábiles sin cambiar de estado.
 * No incluye los bugs en Devuelto.
 */
export function staleItems(
  items: WorkItem[],
  updates: Map<number, WorkItemUpdate[]>,
  opts: { now: number; limit: number; daysOff?: Set<string> },
): { item: WorkItem; days: number }[] {
  const out: { item: WorkItem; days: number }[] = [];
  for (const it of items) {
    if (!isInProgress(it) || isReturnedBug(it)) continue;
    const ups = updates.get(it.id);
    if (!ups) continue;
    const days = workingDaysSince(lastStateChangeMs(ups, it.createdDate), opts.now, opts.daysOff);
    if (days > opts.limit) out.push({ item: it, days });
  }
  return out.sort((a, b) => b.days - a.days);
}

const samePath = (a: unknown, b: string) => typeof a === "string" && norm(a) === norm(b);

/**
 * Sprint (IterationPath) en el que estaba el item en el instante `ms`, según
 * su historial; null si todavía no existía. Si el historial no registra el
 * campo, se asume el sprint actual del item.
 */
export function iterationAt(updates: WorkItemUpdate[], item: WorkItem, ms: number): string | null {
  if (new Date(item.createdDate).getTime() > ms) return null;
  let path: string | null = null;
  let seen = false;
  for (const u of [...updates].sort((a, b) => a.rev - b.rev)) {
    const f = u.fields?.["System.IterationPath"];
    if (!f) continue;
    const date = u.rev === 1 ? item.createdDate : updateDate(u);
    if (!date) continue;
    if (new Date(date).getTime() > ms) {
      // Antes del primer cambio registrado estaba en el valor anterior
      if (!seen && typeof f.oldValue === "string") path = f.oldValue;
      break;
    }
    seen = true;
    if (typeof f.newValue === "string") path = f.newValue;
  }
  if (path != null) return path;
  return seen ? null : item.iterationPath ?? null;
}

/**
 * Compromiso que tenía el item en un momento (ms), según su historial. Si el
 * historial no registra el campo, se asume el Compromiso actual.
 */
export function commitmentAt(updates: WorkItemUpdate[], item: WorkItem, ms: number): string | null {
  let value: string | null = null;
  let seen = false;
  for (const u of [...updates].sort((a, b) => a.rev - b.rev)) {
    const key = Object.keys(u.fields ?? {}).find(isCommitmentField);
    if (!key) continue;
    const f = u.fields![key];
    const date = u.rev === 1 ? item.createdDate : updateDate(u);
    if (!date) continue;
    if (new Date(date).getTime() > ms) {
      // Antes del primer cambio registrado tenía el valor anterior
      if (!seen) value = typeof f.oldValue === "string" ? f.oldValue : null;
      seen = true;
      break;
    }
    seen = true;
    value = typeof f.newValue === "string" ? f.newValue : null;
  }
  return seen ? value : item.commitment ?? null;
}

/** ¿Era Mandatorio en ese momento? */
export const wasMandatory = (updates: WorkItemUpdate[], item: WorkItem, ms: number) =>
  norm(commitmentAt(updates, item, ms)) === "mandatorio";

/** Un item del cumplimiento: cómo estaba al final del sprint */
export interface FulfillmentItem {
  item: WorkItem;
  value: number;
  delivered: boolean;
  /** Estado al final del sprint */
  stateAtFinish: string | null;
  /** Sprint en el que estaba al final del sprint */
  pathAtFinish: string | null;
  /** true si al final estaba en un sprint posterior (arrastrado) */
  carried: boolean;
}

/**
 * Cumplimiento de un sprint ya cerrado: de lo que estaba en el sprint al cierre
 * de la planning (aunque después se haya movido a otro), cuánto quedó completo
 * al terminar el sprint. `candidates` tiene que incluir los items que hoy
 * están en sprints posteriores (lo arrastrado).
 */
export function sprintFulfillment(opts: {
  candidates: WorkItem[];
  updates: Map<number, WorkItemUpdate[]>;
  sprintPath: string;
  cutoffDay: string;
  finishDay: string;
  valueOf: (it: WorkItem) => number;
  /** Filtro a la fecha de la planning (p. ej. que fuera Mandatorio entonces) */
  includeAt?: (updates: WorkItemUpdate[], item: WorkItem, ms: number) => boolean;
  /**
   * ¿Es un sprint posterior a este? Lo completo que al final del sprint está
   * en otro sprint cuenta sólo si NO es posterior (p. ej. se movió a uno
   * anterior y se terminó igual). Sin esto, sólo cuenta si sigue en el sprint.
   */
  isLater?: (path: string) => boolean;
}): { committed: number; delivered: number; items: number; detail: FulfillmentItem[] } {
  const atPlanning = cutoffEndMs(opts.cutoffDay);
  const atFinish = cutoffEndMs(opts.finishDay);
  let committed = 0;
  let delivered = 0;
  let items = 0;
  const detail: FulfillmentItem[] = [];
  for (const it of opts.candidates) {
    const ups = opts.updates.get(it.id);
    if (!ups) continue;
    if (!samePath(iterationAt(ups, it, atPlanning), opts.sprintPath)) continue;
    if (opts.includeAt && !opts.includeAt(ups, it, atPlanning)) continue;
    const v = opts.valueOf(it);
    committed += v;
    items++;
    // Completo al final del sprint y todavía en ese sprint, o movido a uno que
    // no es posterior (si pasó al siguiente, es arrastre y se completó allá)
    const state = stateAt(ups, it.createdDate, atFinish);
    const pathAtFinish = iterationAt(ups, it, atFinish);
    const stayed =
      samePath(pathAtFinish, opts.sprintPath) ||
      (opts.isLater != null && typeof pathAtFinish === "string" && !opts.isLater(pathAtFinish));
    const ok = state != null && DONE_STATES.has(norm(state)) && stayed;
    if (ok) delivered += v;
    detail.push({
      item: it,
      value: v,
      delivered: ok,
      stateAtFinish: state,
      pathAtFinish: typeof pathAtFinish === "string" ? pathAtFinish : null,
      carried:
        typeof pathAtFinish === "string" &&
        !samePath(pathAtFinish, opts.sprintPath) &&
        (opts.isLater ? opts.isLater(pathAtFinish) : true),
    });
  }
  return { committed, delivered, items, detail };
}

/** ¿El estado es de trabajo arrancado y sin terminar? (Active, Bug fixing, Block…) */
const isWorkingState = (state: string) => {
  const s = norm(state);
  return s !== "" && !DONE_STATES.has(s) && !NOT_STARTED_STATES.has(s) && !PAUSED_STATES.has(s);
};

/**
 * Días desde que se empezó a trabajar el item (primera vez en un estado en
 * curso, p. ej. Active) hasta la primera vez que llegó a un estado completo
 * (Ready for test en adelante). null si no pasó por los dos.
 */
export function leadTimeToDone(updates: WorkItemUpdate[]): number | null {
  let start: number | null = null;
  for (const c of stateTimeline(updates)) {
    const t = new Date(c.date).getTime();
    if (Number.isNaN(t)) continue;
    if (start == null) {
      if (isWorkingState(c.state)) start = t;
    } else if (DONE_STATES.has(norm(c.state))) {
      return (t - start) / 86400000;
    }
  }
  return null;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Lead time mediano (días) de los items completos de la lista */
export function medianLeadTime(items: WorkItem[], updates: Map<number, WorkItemUpdate[]>): {
  days: number | null;
  count: number;
} {
  const ds: number[] = [];
  for (const it of items) {
    if (!isDone(it)) continue;
    const ups = updates.get(it.id);
    if (!ups) continue;
    const d = leadTimeToDone(ups);
    if (d != null) ds.push(d);
  }
  return { days: median(ds), count: ds.length };
}

export type Tone = "good" | "warn" | "bad" | "neutral";

/** Tono por umbrales "más alto es mejor" (good desde `good`, warn desde `warn`) */
export const higherIsBetter = (v: number, good: number, warn: number): Tone =>
  v >= good ? "good" : v >= warn ? "warn" : "bad";
/** Tono por umbrales "más bajo es mejor" (good hasta `good`, warn hasta `warn`) */
export const lowerIsBetter = (v: number, good: number, warn: number): Tone =>
  v <= good ? "good" : v <= warn ? "warn" : "bad";
