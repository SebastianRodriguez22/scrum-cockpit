// Carga por persona: cuántos puntos tiene asignados cada uno en el sprint
// contra cuántos puede hacer según su ritmo.
//
// - Ritmo de una persona: puntos completados (Ready for test en adelante) de
//   los items que tiene asignados, en los últimos sprints cerrados, dividido
//   los días que tuvo disponibles en esos sprints (Capacity: días hábiles menos
//   feriados y sus ausencias). Sólo cuentan los sprints en los que figura en
//   Capacity.
// - Los items quedan asignados al dev aunque pasen por testing (verificado con
//   datos reales), así que el asignado es quien lo desarrolló.
// - Puede hacer: ritmo × días disponibles en el sprint. Sin historial propio
//   (alguien nuevo) se usa el ritmo del equipo y se marca.
// - Cuentan US y Bugs con puntos, de cualquier Compromiso: la carga real de
//   cada uno incluye todo lo que tiene asignado.
// - No se muestra a quien no tiene puntos asignados ni historial propio (QA).
import { isDone } from "./workItemStatus";
import type { SprintAvailability } from "./capacity";
import type { WorkItem } from "../types";

export interface LoadSprint {
  items: WorkItem[];
  availability: SprintAvailability | undefined;
}

export interface PersonLoadRow {
  name: string;
  /** Puntos completados en los sprints de referencia */
  pastPoints: number;
  /** Días disponibles en los sprints de referencia */
  pastDays: number;
  /** Puntos por día disponible (null si no se puede calcular) */
  rate: number | null;
  /** true si el ritmo es el del equipo (no tiene historial propio) */
  teamRate: boolean;
  /** Días disponibles en el sprint (null si no figura en Capacity) */
  days: number | null;
  /** Puntos que se espera que haga en el sprint */
  canDo: number | null;
  /** Puntos asignados en el sprint */
  assigned: number;
  /** De lo asignado, lo ya completado */
  done: number;
  /** assigned / canDo */
  load: number | null;
  items: WorkItem[];
}

// Sin distinguir mayúsculas y sin sufijos: la misma persona puede figurar como
// "Ariel Abaca" en Capacity y "Ariel Abaca (Hotmail)" en los items
const key = (name: string) =>
  name
    .replace(/\s*<[^>]*>\s*$/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim()
    .toLowerCase();
const pts = (it: WorkItem) => it.storyPoints ?? 0;
const counts = (it: WorkItem) => pts(it) > 0 && it.type !== "Task";

export function buildPersonLoad(opts: { current: LoadSprint; past: LoadSprint[] }): {
  rows: PersonLoadRow[];
  teamRate: number | null;
} {
  // Ritmo de cada persona en los sprints de referencia
  const hist = new Map<string, { points: number; days: number }>();
  let teamPoints = 0;
  let teamDays = 0;
  for (const s of opts.past) {
    const avail = s.availability;
    if (!avail) continue;
    const daysOf = new Map(avail.perPerson.map((p) => [key(p.name), p.days]));
    for (const [k, days] of daysOf) {
      const h = hist.get(k) ?? { points: 0, days: 0 };
      h.days += days;
      hist.set(k, h);
      teamDays += days;
    }
    for (const it of s.items) {
      if (!counts(it) || !isDone(it) || !it.assignedTo) continue;
      const k = key(it.assignedTo);
      if (!daysOf.has(k)) continue;
      hist.get(k)!.points += pts(it);
      teamPoints += pts(it);
    }
  }
  const teamRate = teamDays > 0 ? teamPoints / teamDays : null;

  // Personas del sprint: las de Capacity y cualquiera con puntos asignados
  const names = new Map<string, string>();
  for (const p of opts.current.availability?.perPerson ?? []) names.set(key(p.name), p.name.trim());
  const itemsOf = new Map<string, WorkItem[]>();
  for (const it of opts.current.items) {
    if (!counts(it) || !it.assignedTo) continue;
    const k = key(it.assignedTo);
    if (!names.has(k)) names.set(k, it.assignedTo.trim());
    const arr = itemsOf.get(k);
    if (arr) arr.push(it);
    else itemsOf.set(k, [it]);
  }
  const daysNow = new Map((opts.current.availability?.perPerson ?? []).map((p) => [key(p.name), p.days]));

  const rows: PersonLoadRow[] = [...names.entries()].map(([k, name]) => {
    const h = hist.get(k);
    const own = h && h.days > 0 && h.points > 0 ? h.points / h.days : null;
    const rate = own ?? teamRate;
    const days = daysNow.get(k) ?? null;
    const items = itemsOf.get(k) ?? [];
    const assigned = items.reduce((s, it) => s + pts(it), 0);
    const canDo = rate != null && days != null ? rate * days : null;
    return {
      name,
      pastPoints: h?.points ?? 0,
      pastDays: h?.days ?? 0,
      rate,
      teamRate: own == null && rate != null,
      days,
      canDo,
      assigned,
      done: items.filter(isDone).reduce((s, it) => s + pts(it), 0),
      load: canDo && canDo > 0 ? assigned / canDo : null,
      items,
    };
  });
  // Sin puntos asignados ni historial propio (p. ej. QA): no aplica
  const shown = rows.filter((r) => r.assigned > 0 || (r.pastPoints > 0 && r.pastDays > 0));
  shown.sort((a, b) => (b.load ?? -1) - (a.load ?? -1) || b.assigned - a.assigned);
  return { rows: shown, teamRate };
}
