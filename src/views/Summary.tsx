// Resumen: KPIs del sprint en tarjetas con un número grande, para leer de un
// vistazo. Sólo muestra números (el detalle está en Evolutivo).
//
// - Cómo va el sprint: items de Compromiso Mandatorio.
// - Compromiso: Mandatorio, en story points.
// - Flujo: US y Bugs del sprint (lead time: sólo Mandatorio).
// Completo = Ready for test en adelante (igual que el resto de la app).
import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { resolveConfig, useStore } from "../store/useStore";
import type { WorkItem } from "../types";
import type { WorkItemUpdate } from "../lib/azureDevOps";
import { useWindowedItems } from "../lib/useWindowedItems";
import { useSprintDates } from "../lib/useSprintDates";
import { useCapacity } from "../lib/useCapacity";
import { sprintAvailability, teamDaysOffSet, type SprintAvailability } from "../lib/capacity";
import { buildVelocity, phaseOf, type VelocitySprint } from "../lib/velocity";
import { fetchUpdates } from "../lib/leadTime";
import { defaultCutoff, isUnplanned, sprintEntry } from "../lib/unplanned";
import { isDone, isUserStory } from "../lib/workItemStatus";
import { lastPathSegment } from "../lib/format";
import { ItemRow } from "./Metrics";
import { PersonLoadPanel } from "./PersonLoadPanel";
import { FulfillmentDetail } from "./FulfillmentDetail";
import { buildPersonLoad } from "../lib/personLoad";
import { Section, Tile } from "../components/Kpi";
import {
  higherIsBetter,
  isFlowItem,
  isInProgress,
  isMandatory,
  lowerIsBetter,
  medianLeadTime,
  sprintFulfillment,
  sprintProgress,
  staleItems,
  wasMandatory,
  type Tone,
} from "../lib/kpis";

/** Días hábiles sin cambiar de estado para considerar un item estancado */
const STALE_DAYS = 5;
/** Sprints cerrados que entran al promedio de velocidad */
const VELOCITY_WINDOW = 3;

const pts = (it: WorkItem) => it.storyPoints ?? 0;
const sumPts = (xs: WorkItem[]) => xs.reduce((s, it) => s + pts(it), 0);
const fmt = (n: number, dec = 0) =>
  n.toLocaleString("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const pct = (n: number) => `${Math.round(n * 100)} %`;

export default function Summary() {
  const windowed = useWindowedItems();
  const iterations = useStore((s) => s.iterations);
  const config = useStore((s) => s.config);
  const envPat = useStore((s) => s.envPat);
  const cutoffs = useStore((s) => s.planningCutoffs);
  const datesOf = useSprintDates();
  const [picked, setPicked] = useState<string | null>(null);
  const [showStale, setShowStale] = useState(false);
  const [showFulfill, setShowFulfill] = useState(false);
  const now = Date.now();

  // Sprints con fechas, del más nuevo al más viejo
  const sprints = useMemo<VelocitySprint[]>(() => {
    const groups = new Map<string, WorkItem[]>();
    for (const it of windowed) {
      if (!it.iterationPath) continue;
      const arr = groups.get(it.iterationPath);
      if (arr) arr.push(it);
      else groups.set(it.iterationPath, [it]);
    }
    return [...groups.entries()]
      .flatMap(([path, items]) => {
        const d = datesOf(path);
        return d?.start && d?.finish
          ? [{ path, label: lastPathSegment(path), start: d.start, finish: d.finish, items }]
          : [];
      })
      .sort((a, b) => b.start.localeCompare(a.start));
  }, [windowed, datesOf]);

  const currentPath = iterations.find((it) => it.attributes?.timeFrame === "current")?.path;
  const sprint =
    sprints.find((s) => s.path === picked) ??
    sprints.find((s) => s.path.toLowerCase() === currentPath?.toLowerCase()) ??
    sprints.find((s) => phaseOf(s.start, s.finish, now) !== "future") ??
    sprints[0];
  const prev = sprint ? sprints.find((s) => s.start < sprint.start) : undefined;

  // Capacidad (días-persona y feriados) de todos los sprints
  const paths = useMemo(() => sprints.map((s) => s.path), [sprints]);
  const cap = useCapacity(paths);
  const availability = useMemo(() => {
    const m = new Map<string, SprintAvailability>();
    if (!cap.ready) return m;
    for (const s of sprints) {
      const a = sprintAvailability({
        start: s.start,
        finish: s.finish,
        capacity: cap.byPath.get(s.path.toLowerCase()),
        teamMembers: cap.teamMembers,
      });
      if (a.people > 0) m.set(s.path, a);
    }
    return m;
  }, [sprints, cap.ready, cap.byPath, cap.teamMembers]);
  const daysOff = useMemo(
    () => teamDaysOffSet(sprint ? cap.byPath.get(sprint.path.toLowerCase()) : null),
    [cap.byPath, sprint],
  );

  const velocity = useMemo(
    () =>
      buildVelocity(sprints, {
        include: isMandatory,
        valueOf: pts,
        window: VELOCITY_WINDOW,
        now,
        personDaysOf: (path) => availability.get(path)?.personDays ?? null,
      }),
    // `now` cambia en cada render: alcanza con recalcular cuando cambian los datos
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sprints, availability],
  );

  // Items cuyo historial hace falta: US y Bugs del sprint y del anterior, más
  // lo que tiene Compromiso y hoy está en sprints posteriores al anterior (lo
  // arrastrado, para el cumplimiento) o en el sprint previo al anterior (lo
  // que se terminó y se movió para atrás). Con cualquier Compromiso: lo que cuenta
  // es el que tenía en la planning, que puede no ser el de hoy.
  const needed = useMemo(() => {
    if (!sprint) return [];
    const m = new Map<number, WorkItem>();
    const hasCommitment = (it: WorkItem) => !!it.commitment?.trim();
    for (const it of sprint.items) if (isFlowItem(it)) m.set(it.id, it);
    if (prev) {
      for (const it of prev.items) if (isFlowItem(it) || hasCommitment(it)) m.set(it.id, it);
      for (const s of sprints) if (s.start > prev.start) for (const it of s.items) if (hasCommitment(it)) m.set(it.id, it);
      // Lo que se terminó y se movió a un sprint anterior (también cuenta)
      const before = sprints.find((s) => s.start < prev.start);
      if (before) for (const it of before.items) if (hasCommitment(it)) m.set(it.id, it);
    }
    return [...m.values()];
  }, [sprint, prev, sprints]);

  const [updates, setUpdates] = useState<Map<number, WorkItemUpdate[]>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadingRef = useRef(false);
  useEffect(() => {
    if (loadingRef.current) return;
    const missing = needed.filter((it) => !updates.has(it.id));
    if (missing.length === 0) return;
    const eff = resolveConfig(config, envPat);
    if (!eff || !eff.pat) return;
    loadingRef.current = true;
    setError(null);
    setProgress({ done: 0, total: missing.length });
    fetchUpdates(eff, missing, (done, total) => setProgress({ done, total }))
      .then((fetched) => setUpdates((p) => new Map([...p, ...fetched])))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        loadingRef.current = false;
        setProgress(null);
      });
  }, [needed, updates, config, envPat]);
  const historyReady = needed.every((it) => updates.has(it.id));

  if (!sprint) {
    return <p className="p-6 text-sm text-slate-500">No hay sprints con fechas en la ventana actual.</p>;
  }

  const phase = phaseOf(sprint.start, sprint.finish, now);
  const startDay = defaultCutoff(sprint.start);
  const finishDay = defaultCutoff(sprint.finish);
  const prog = sprintProgress(startDay, finishDay, now, daysOff);
  const elapsed = phase === "closed" ? 1 : phase === "future" ? 0 : prog.fraction;

  // ── Cómo va el sprint (Mandatorio) ──
  const mand = sprint.items.filter(isMandatory);
  const mandPts = sumPts(mand);
  const usePtsMand = mandPts > 0;
  const mandDone = mand.filter(isDone);
  const mandPending = mand.filter((it) => !isDone(it));
  const mandPct = mand.length
    ? usePtsMand
      ? sumPts(mandDone) / mandPts
      : mandDone.length / mand.length
    : null;
  const mandTone: Tone =
    mandPct == null ? "neutral" : higherIsBetter(mandPct * 100, elapsed * 100, elapsed * 100 - 10);

  // ── Compromiso ──
  const row = velocity.rows.find((r) => r.path === sprint.path);
  const summary = velocity.summary;
  const target = row?.expected ?? (summary.count > 0 ? summary.avg : null);
  const load = row && target ? row.scope / target : null;
  const fulfillment =
    prev && historyReady
      ? sprintFulfillment({
          candidates: needed,
          includeAt: wasMandatory,
          // Posterior = empieza después; uno desconocido (sin fechas) se toma como posterior
          isLater: (path) => {
            const other = sprints.find((s) => s.path.toLowerCase() === path.toLowerCase());
            return !other || other.start > prev.start;
          },
          updates,
          sprintPath: prev.path,
          cutoffDay: cutoffs[prev.path] ?? defaultCutoff(prev.start),
          finishDay: defaultCutoff(prev.finish),
          valueOf: pts,
        })
      : null;
  const fulfillPct = fulfillment && fulfillment.committed > 0 ? fulfillment.delivered / fulfillment.committed : null;
  const avail = availability.get(sprint.path);
  const stability =
    summary.count < 2 ? "" : summary.variability < 0.15 ? "estable" : summary.variability < 0.3 ? "moderada" : "variable";

  // ── Carga por persona: ritmo de los últimos sprints cerrados anteriores ──
  const loadRef = sprints
    .filter((s) => s.start < sprint.start && phaseOf(s.start, s.finish, now) === "closed" && availability.has(s.path))
    .slice(0, VELOCITY_WINDOW);
  const personLoad = cap.ready
    ? buildPersonLoad({
        current: { items: sprint.items, availability: avail },
        past: loadRef.map((s) => ({ items: s.items, availability: availability.get(s.path) })),
      })
    : null;
  const loadRefLabel =
    loadRef.length === 0
      ? "ningún sprint cerrado"
      : loadRef.length === 1
        ? loadRef[0].label
        : `${loadRef[loadRef.length - 1].label} a ${loadRef[0].label}`;

  // ── Flujo (US y Bugs) ──
  const flow = sprint.items.filter(isFlowItem);
  const wip = flow.filter(isInProgress);
  const people = avail?.people || new Set(wip.map((it) => it.assignedTo).filter(Boolean)).size;
  const stale = historyReady ? staleItems(flow, updates, { now, limit: STALE_DAYS, daysOff }) : null;

  const stories = sprint.items.filter(isUserStory);
  const cutoff = cutoffs[sprint.path] ?? startDay;
  const unplannedStories = historyReady
    ? stories.filter((it) => isUnplanned(sprintEntry(updates.get(it.id) ?? [], sprint.path, it.createdDate, it.createdBy), cutoff))
    : null;
  const storiesPts = sumPts(stories);
  const usePtsUnpl = storiesPts > 0;
  const unplPct =
    unplannedStories && stories.length
      ? usePtsUnpl
        ? sumPts(unplannedStories) / storiesPts
        : unplannedStories.length / stories.length
      : null;

  const lead = historyReady ? medianLeadTime(mand, updates) : null;
  const prevLead = historyReady && prev ? medianLeadTime(prev.items.filter(isMandatory), updates) : null;
  const openItem = (id: number) => {
    if (config) void openUrl(`https://dev.azure.com/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/_workitems/edit/${id}`);
  };
  const leadDelta = lead?.days != null && prevLead?.days != null ? lead.days - prevLead.days : null;

  const loadingText = progress ? `leyendo historial ${progress.done}/${progress.total}` : "…";

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500"
            value={sprint.path}
            onChange={(e) => setPicked(e.target.value)}
          >
            {sprints.map((s) => {
              const ph = phaseOf(s.start, s.finish, now);
              return (
                <option key={s.path} value={s.path}>
                  {s.label}
                  {ph === "current" ? " (actual)" : ph === "future" ? " (próximo)" : ""}
                </option>
              );
            })}
          </select>
          <span className="text-sm text-slate-400">
            {phase === "current"
              ? `día ${prog.elapsed} de ${prog.total} · quedan ${prog.left} días hábiles`
              : phase === "closed"
                ? `sprint cerrado · ${prog.total} días hábiles`
                : `empieza el ${startDay.slice(8, 10)}/${startDay.slice(5, 7)} · ${prog.total} días hábiles`}
          </span>
          <span className="ml-auto text-xs text-slate-500">
            {progress && `Leyendo historial ${progress.done}/${progress.total}…`}
            {cap.loading && !progress && "Leyendo Capacity…"}
            {error && <span className="text-red-400">{error}</span>}
            {cap.error && !error && <span className="text-red-400">Capacity: {cap.error}</span>}
          </span>
        </div>

        <Section title="Cómo va el sprint" hint="Compromiso Mandatorio">
          <Tile
            label="Mandatorios completados"
            value={mandPct == null ? "—" : pct(mandPct)}
            tone={mandTone}
            context={
              mandPct == null
                ? "no hay items Mandatorio"
                : phase === "current"
                  ? `con ${pct(elapsed)} del sprint transcurrido`
                  : phase === "closed"
                    ? "sprint cerrado"
                    : "el sprint no empezó"
            }
            help="Completo = Ready for test en adelante. Verde si va al ritmo del sprint (o adelante), ámbar hasta 10 puntos atrás, rojo más atrás."
          />
          <Tile
            label="Mandatorios pendientes"
            value={fmt(mandPending.length)}
            tone={mand.length && mandPending.length === 0 ? "good" : "neutral"}
            context={`items · ${fmt(sumPts(mandPending))} pts por hacer`}
            help={mandPending.map((it) => `${it.id} · ${it.title} (${it.state})`).join("\n") || undefined}
          />
        </Section>

        <Section title="Compromiso" hint="Mandatorio, en story points">
          <Tile
            label="Carga vs. esperable"
            value={load == null ? "—" : pct(load)}
            tone={load == null ? "neutral" : lowerIsBetter(Math.round(load * 100), 100, 125)}
            context={
              row && target
                ? `${fmt(row.scope)} pts cargados, se esperan ${fmt(target)}${row.expected == null ? " (promedio, sin Capacity)" : ""}`
                : "sin sprints cerrados para comparar"
            }
            help="Lo esperable sale del ritmo de los últimos sprints por la capacidad de este sprint. Verde hasta 100 %, ámbar hasta 125 %, rojo arriba."
          />
          <Tile
            label="Cumplimiento sprint anterior"
            value={!prev ? "—" : fulfillment == null ? loadingText : fulfillPct == null ? "—" : pct(fulfillPct)}
            tone={fulfillPct == null ? "neutral" : higherIsBetter(fulfillPct * 100, 85, 70)}
            context={
              !prev
                ? "no hay sprint anterior en la ventana"
                : fulfillment
                  ? `${fmt(fulfillment.delivered)} de ${fmt(fulfillment.committed)} pts comprometidos · ${prev.label}`
                  : prev.label
            }
            help="De lo que era Mandatorio y estaba en el sprint anterior al cierre de su planning (aunque después se haya arrastrado o cambiado de Compromiso), cuánto quedó completo al terminar. Verde desde 85 %, ámbar desde 70 %. Click para ver el detalle."
            active={showFulfill}
            onClick={fulfillment?.detail.length ? () => setShowFulfill((v) => !v) : undefined}
          />
          <Tile
            label="Velocidad promedio"
            value={summary.count ? `${fmt(summary.avg)} pts` : "—"}
            tone="neutral"
            context={
              summary.count
                ? `últimos ${summary.count}${stability ? ` · ±${Math.round(summary.variability * 100)} % ${stability}` : ""}`
                : "sin sprints cerrados"
            }
            help="Completado por sprint, promedio de los últimos sprints cerrados."
          />
          <Tile
            label="Ritmo"
            value={summary.rate == null ? "—" : fmt(summary.rate, 2)}
            tone="neutral"
            context={
              summary.rate == null
                ? cap.ready
                  ? "falta la capacidad de algún sprint"
                  : "leyendo Capacity…"
                : `pts por día-persona${avail ? ` · ≈ ${fmt(summary.rate * avail.people, 1)} pts por día con ${avail.people} personas` : ""}`
            }
            help="Puntos completados por día-persona disponible en los últimos sprints cerrados (descuenta feriados y ausencias cargados en Capacity)."
          />
        </Section>

        {showFulfill && fulfillment && prev && (
          <FulfillmentDetail
            sprintLabel={prev.label}
            detail={fulfillment.detail}
            onOpen={openItem}
            onClose={() => setShowFulfill(false)}
          />
        )}

        {personLoad ? (
          <PersonLoadPanel rows={personLoad.rows} reference={loadRefLabel} onOpen={openItem} />
        ) : (
          <p className="text-xs text-slate-500">Carga por persona: leyendo Capacity…</p>
        )}

        <Section title="Flujo del trabajo" hint="US y Bugs del sprint">
          <Tile
            label="Trabajo en curso"
            value={fmt(wip.length)}
            tone="neutral"
            context={`items${people ? ` · ${fmt(wip.length / people, 1)} por persona` : ""}`}
            help="Arrancados y sin completar (Active, Bug fixing, Block…). No cuenta New, Ready ni On hold."
          />
          <Tile
            label="Estancados"
            value={stale == null ? loadingText : fmt(stale.length)}
            tone={stale == null ? "neutral" : stale.length > 0 ? "bad" : "good"}
            context={`en curso, más de ${STALE_DAYS} días hábiles sin cambiar de estado (sin bugs devueltos)`}
            help={stale?.length ? "Click para ver cuáles son" : undefined}
            active={showStale}
            onClick={stale?.length ? () => setShowStale((v) => !v) : undefined}
          />
          <Tile
            label="No planeado"
            value={unplPct == null ? (unplannedStories ? "—" : loadingText) : pct(unplPct)}
            tone={unplPct == null ? "neutral" : unplPct < 0.15 ? "good" : unplPct < 0.25 ? "warn" : "bad"}
            context={
              unplannedStories
                ? usePtsUnpl
                  ? `${fmt(sumPts(unplannedStories))} pts entraron después de la planning`
                  : `${unplannedStories.length} US entraron después de la planning`
                : "US que entraron después de la planning"
            }
            help="US que entraron al sprint después del corte de la planning. Ámbar desde 15 %, rojo desde 25 %."
          />
          <Tile
            label="Lead time mediano"
            value={lead == null ? loadingText : lead.days == null ? "—" : `${fmt(lead.days)} días`}
            tone="neutral"
            context={
              lead?.days == null
                ? "sin items completos"
                : leadDelta != null && Math.round(leadDelta) !== 0
                  ? `${leadDelta < 0 ? "↓" : "↑"} ${fmt(Math.abs(leadDelta))} vs. sprint anterior`
                  : leadDelta != null
                    ? "igual que el sprint anterior"
                    : `${lead.count} items completos`
            }
            help="Mandatorios completos del sprint: días desde que se empezó a trabajar (primera vez en Active, Bug fixing…) hasta que llegó por primera vez a Ready for test (o más). Mediana."
          />
        </Section>

        {showStale && stale && stale.length > 0 && (
          <div className="bg-slate-900 border border-rose-800/70 rounded-xl p-4">
            <div className="flex items-center mb-2">
              <h3 className="text-sm font-semibold text-slate-300">
                Estancados · más de {STALE_DAYS} días hábiles sin cambiar de estado
              </h3>
              <button onClick={() => setShowStale(false)} className="ml-auto text-xs text-slate-500 hover:text-slate-300">
                cerrar ✕
              </button>
            </div>
            <ul className="space-y-1">
              {stale.map(({ item, days }) => (
                <li key={item.id}>
                  <button
                    onClick={() => openItem(item.id)}
                    title="Abrir en Azure DevOps"
                    className="w-full flex items-center gap-3 text-left rounded-lg px-2 py-1 hover:bg-slate-800"
                  >
                    <div className="flex-1 min-w-0">
                      <ItemRow item={item} />
                    </div>
                    <span className="text-xs text-slate-400 shrink-0">{item.state}</span>
                    <span className="text-xs text-slate-500 shrink-0 w-40 truncate text-right">{item.assignedTo ?? "sin asignar"}</span>
                    <span className="text-xs font-semibold text-rose-300 shrink-0 w-16 text-right tabular-nums">
                      {days} días
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
