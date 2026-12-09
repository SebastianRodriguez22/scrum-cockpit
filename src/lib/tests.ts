// Resumen de un plan de pruebas a partir de sus test points (resultado de la
// última ejecución de cada caso).
import type { TestPlan, TestPoint } from "./azureDevOps";

export type OutcomeGroup = "passed" | "failed" | "blocked" | "notRun" | "other";

/** Agrupa los outcomes de Azure DevOps */
export function outcomeGroup(outcome: string): OutcomeGroup {
  const o = outcome.trim().toLowerCase();
  if (o === "passed") return "passed";
  if (o === "failed") return "failed";
  if (o === "blocked") return "blocked";
  if (o === "" || o === "unspecified" || o === "none" || o === "notexecuted" || o === "inprogress" || o === "paused")
    return "notRun";
  return "other"; // notApplicable, error, timeout, aborted…
}

export interface Counts {
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  notRun: number;
  other: number;
}

const empty = (): Counts => ({ total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0, other: 0 });

export function countPoints(points: TestPoint[]): Counts {
  const c = empty();
  for (const p of points) {
    c.total++;
    c[outcomeGroup(p.outcome)]++;
  }
  return c;
}

/** Casos ejecutados (todo lo que no está sin correr) */
export const executed = (c: Counts) => c.total - c.notRun;

export interface GroupRow {
  name: string;
  counts: Counts;
}

/** Conteo por suite (módulo), en el orden en que vienen las suites */
export function bySuite(points: TestPoint[], suiteOrder: { id: number; name: string }[]): GroupRow[] {
  const m = new Map<number, TestPoint[]>();
  for (const p of points) {
    const arr = m.get(p.suiteId);
    if (arr) arr.push(p);
    else m.set(p.suiteId, [p]);
  }
  return suiteOrder.filter((s) => m.has(s.id)).map((s) => ({ name: s.name, counts: countPoints(m.get(s.id)!) }));
}

export interface TesterRow extends GroupRow {
  /** Parte de los casos del plan asignada a esta persona (0..1) */
  share: number;
}

/** Distribución de casos por tester asignado, de mayor a menor */
export function byTester(points: TestPoint[]): TesterRow[] {
  const m = new Map<string, TestPoint[]>();
  for (const p of points) {
    const k = p.tester?.trim() || "Sin asignar";
    const arr = m.get(k);
    if (arr) arr.push(p);
    else m.set(k, [p]);
  }
  const total = points.length || 1;
  return [...m.entries()]
    .map(([name, ps]) => ({ name, counts: countPoints(ps), share: ps.length / total }))
    .sort((a, b) => b.counts.total - a.counts.total || a.name.localeCompare(b.name));
}

export const isRegression = (p: TestPlan) => /^\s*regresi[oó]n\b/i.test(p.name);
export const isSprintTests = (p: TestPlan) => /^\s*tests?\s+iteraci[oó]n\b/i.test(p.name);

/** Planes de regresión y de tests del sprint, del más nuevo al más viejo (por id) */
export function relevantPlans(plans: TestPlan[]): TestPlan[] {
  return plans.filter((p) => isRegression(p) || isSprintTests(p)).sort((a, b) => b.id - a.id);
}

/** Primer día con ejecuciones del plan ("YYYY-MM-DD"), si hay */
export function firstRunDay(points: TestPoint[]): string | null {
  let min: string | null = null;
  for (const p of points) if (p.runDate && (min == null || p.runDate < min)) min = p.runDate;
  return min ? min.slice(0, 10) : null;
}

export interface RunnerRow {
  name: string;
  /** Casos asignados en el plan */
  assigned: number;
  /** Casos cuyo último resultado cargó esta persona */
  executed: number;
  /** Parte de lo ejecutado del plan (0..1) */
  share: number;
}

/** Quién completó los casos del plan (quién cargó el último resultado de cada uno) */
export function byRunner(points: TestPoint[]): RunnerRow[] {
  const m = new Map<string, RunnerRow>();
  const get = (name: string) => {
    let r = m.get(name);
    if (!r) {
      r = { name, assigned: 0, executed: 0, share: 0 };
      m.set(name, r);
    }
    return r;
  };
  let total = 0;
  for (const p of points) {
    if (p.tester?.trim()) get(p.tester.trim()).assigned++;
    if (outcomeGroup(p.outcome) !== "notRun" && p.runBy?.trim()) {
      get(p.runBy.trim()).executed++;
      total++;
    }
  }
  return [...m.values()]
    .map((r) => ({ ...r, share: total ? r.executed / total : 0 }))
    .sort((a, b) => b.executed - a.executed || b.assigned - a.assigned || a.name.localeCompare(b.name));
}
