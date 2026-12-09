// Quién testeó cada US / Bug, a partir del historial de cambios de estado.
//
// Flujo del equipo: Ready for test → Testing → To merge → Merge → Testing
// (verificación después del merge) → Closed. Reglas:
// - Tomó: el primero que lo pasó de Ready for test a Testing antes del merge.
//   Si entró a Testing desde otro estado (p. ej. el desarrollador lo pasó de
//   Active a Testing), cuenta quien lo sacó de Testing (quien lo probó).
//   Si nunca pasó por Testing y alguien lo pasó de Ready for test a To merge, ese.
// - Aprobó: el último que lo pasó a To merge desde Testing o desde Ready for test
//   (segunda vuelta después de una devolución), o de Testing directo a Merge.
// - Devolución: antes del merge, de Testing a Active / Bug fixing / New /
//   In Progress / Devuelto. Testing → Ready for test no es devolución (lo soltó).
// - Verificación post-merge: Testing después de haber llegado a Merge. Cerrarlo
//   directo de Merge a Closed no cuenta (es el cierre de la versión, no una prueba).
//   Si después vuelve a desarrollo, es una falla post-merge.
// - Sin prueba previa: llegó a Merge sin haber pasado antes por Testing ni por
//   To merge.
// - Días en Testing: suma de todos los tramos en Testing (antes y después del merge).
import type { WorkItemUpdate } from "./azureDevOps";
import { updateDate } from "./leadTime";

const norm = (s: unknown) => (typeof s === "string" ? s.trim().toLowerCase() : "");
const TESTING = "testing";
const TO_MERGE = "to merge";
const MERGE = "merge";
const READY_FOR_TEST = "ready for test";
/** Estados de desarrollo: volver a uno de estos desde Testing es una devolución */
export const DEV_STATES = new Set(["active", "bug fixing", "new", "in progress", "devuelto"]);

/** Algunas identidades vienen como "Apellido, Nombre <mail>": se saca el mail */
export const cleanName = (name?: string) => name?.replace(/\s*<[^>]*>\s*$/, "").trim() || undefined;

export interface StateStep {
  from: string;
  to: string;
  by?: string;
  /** ms */
  at: number;
}

/** Cambios de estado del item, en orden, con quién y cuándo */
export function stateSteps(updates: WorkItemUpdate[], createdDate: string): StateStep[] {
  const out: StateStep[] = [];
  for (const u of [...updates].sort((a, b) => a.rev - b.rev)) {
    const f = u.fields?.["System.State"];
    if (!f || typeof f.newValue !== "string") continue;
    const date = u.rev === 1 ? createdDate : updateDate(u);
    if (!date) continue;
    out.push({ from: norm(f.oldValue), to: norm(f.newValue), by: cleanName(u.revisedBy?.displayName), at: new Date(date).getTime() });
  }
  return out;
}

export interface PostMerge {
  by?: string;
  at: number;
  /** closed: pasó; failed: volvió a desarrollo; pending: sigue en Testing u otro */
  result: "closed" | "failed" | "pending";
}

export interface TestingTrack {
  /** Pasó alguna vez por Testing */
  tested: boolean;
  takenBy?: string;
  takenAt?: number;
  approvedBy?: string;
  approvedAt?: number;
  /** Devoluciones a desarrollo antes del merge, con quién las hizo */
  returns: { by?: string; at: number }[];
  postMerge: PostMerge | null;
  mergedWithoutTest: boolean;
  /** Días (corridos) en Testing, sumando todos los tramos */
  testingDays: number;
  inTestingNow: boolean;
}

export function trackTesting(updates: WorkItemUpdate[], createdDate: string, now = Date.now()): TestingTrack {
  const steps = stateSteps(updates, createdDate);
  const t: TestingTrack = {
    tested: false,
    returns: [],
    postMerge: null,
    mergedWithoutTest: false,
    testingDays: 0,
    inTestingNow: false,
  };
  let merged = false;
  let testedBeforeMerge = false;
  let enteredTesting: number | null = null;
  // Tramo de Testing pre-merge cuyo tester se define al salir
  let pendingTake: number | null = null;
  for (const s of steps) {
    if (pendingTake != null && s.from === TESTING && s.to !== TESTING) {
      if (!t.takenBy) {
        t.takenBy = s.by;
        t.takenAt = pendingTake;
      }
      pendingTake = null;
    }
    // Salida de Testing: cierra el tramo
    if (enteredTesting != null && s.to !== TESTING) {
      t.testingDays += (s.at - enteredTesting) / 86400000;
      enteredTesting = null;
    }
    if (s.to === TESTING && s.from !== TESTING) {
      t.tested = true;
      enteredTesting = s.at;
      if (merged) {
        t.postMerge = { by: s.by, at: s.at, result: "pending" };
      } else {
        testedBeforeMerge = true;
        if (!t.takenBy) {
          if (s.from === READY_FOR_TEST) {
            t.takenBy = s.by;
            t.takenAt = s.at;
          } else pendingTake = s.at;
        }
      }
    } else if (s.from === TESTING) {
      if (s.to === TO_MERGE || (s.to === MERGE && !merged)) {
        t.approvedBy = s.by;
        t.approvedAt = s.at;
        testedBeforeMerge = true;
      } else if (DEV_STATES.has(s.to)) {
        if (merged && t.postMerge) t.postMerge.result = "failed";
        else t.returns.push({ by: s.by, at: s.at });
      } else if (s.to === "closed" && merged && t.postMerge) {
        t.postMerge.result = "closed";
      }
    }
    // Aprobado sin pasar por el estado Testing (Ready for test → To merge),
    // típico de la segunda vuelta después de una devolución
    if (s.to === TO_MERGE && s.from === READY_FOR_TEST && !merged) {
      t.approvedBy = s.by;
      t.approvedAt = s.at;
      testedBeforeMerge = true;
      // Lo probó sin moverlo a Testing: también es quien lo tomó
      if (!t.takenBy && pendingTake == null) {
        t.takenBy = s.by;
        t.takenAt = s.at;
      }
    } else if (s.to === TO_MERGE && s.from !== TESTING && !merged) testedBeforeMerge = true;
    if (s.to === MERGE && !merged) {
      merged = true;
      if (!testedBeforeMerge) t.mergedWithoutTest = true;
    }
    // Si vuelve a desarrollo después del merge, el ciclo arranca de nuevo
    if (merged && DEV_STATES.has(s.to)) {
      merged = false;
      testedBeforeMerge = false;
    }
  }
  if (enteredTesting != null) {
    t.testingDays += (now - enteredTesting) / 86400000;
    t.inTestingNow = true;
  }
  return t;
}

export interface TesterSummary {
  name: string;
  /** Items que tomó (primero en pasarlos a Testing) */
  taken: number;
  /** Parte de los items tomados del sprint (0..1) */
  share: number;
  approved: number;
  /** Devoluciones a desarrollo que hizo */
  returns: number;
  /** Verificaciones post-merge que hizo */
  postMerge: number;
  /** Mediana de días en Testing de los items que tomó */
  medianDays: number | null;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function summarizeTesters(tracks: TestingTrack[]): TesterSummary[] {
  const m = new Map<string, TesterSummary & { days: number[] }>();
  const get = (name: string | undefined) => {
    const k = name?.trim() || "Desconocido";
    let r = m.get(k);
    if (!r) {
      r = { name: k, taken: 0, share: 0, approved: 0, returns: 0, postMerge: 0, medianDays: null, days: [] };
      m.set(k, r);
    }
    return r;
  };
  let totalTaken = 0;
  for (const t of tracks) {
    if (t.takenBy !== undefined || t.takenAt !== undefined) {
      const r = get(t.takenBy);
      r.taken++;
      r.days.push(t.testingDays);
      totalTaken++;
    }
    if (t.approvedAt !== undefined) get(t.approvedBy).approved++;
    for (const ret of t.returns) get(ret.by).returns++;
    if (t.postMerge) get(t.postMerge.by).postMerge++;
  }
  return [...m.values()]
    .map(({ days, ...r }) => ({ ...r, share: totalTaken ? r.taken / totalTaken : 0, medianDays: median(days) }))
    .sort((a, b) => b.taken - a.taken || b.postMerge - a.postMerge || a.name.localeCompare(b.name));
}
