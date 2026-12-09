// Tests: seguimiento de los planes de prueba de Azure DevOps (regresión y
// tests del sprint). Sólo lectura: planes, suites y el resultado de la última
// ejecución de cada caso.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { resolveConfig, useStore } from "../store/useStore";
import { getPlanPoints, getTestPlans, type TestPlan, type TestPoint, type TestSuite } from "../lib/azureDevOps";
import {
  byRunner,
  byTester,
  bySuite,
  countPoints,
  executed,
  firstRunDay,
  isRegression,
  outcomeGroup,
  relevantPlans,
  type Counts,
} from "../lib/tests";
import { lastPathSegment } from "../lib/format";
import { Section, Tile } from "../components/Kpi";
import SprintTestingPanel from "./SprintTestingPanel";
import VersionClosePanel from "./VersionClosePanel";
import { versionOf } from "../lib/versionClose";
import ErrorBoundary from "../components/ErrorBoundary";
import type { AzureConfig } from "../types";

/** Regresiones que se comparan en la tendencia */
const TREND_PLANS = 5;
/** Más de esta parte de los casos en una persona se marca */
const SHARE_WARN = 0.5;
const TTL_MS = 5 * 60 * 1000;

interface PlanData {
  suites: TestSuite[];
  points: TestPoint[];
}

// Caché por org/proyecto/plan, para no volver a pedir todo al cambiar de pestaña
const planCache = new Map<string, { at: number; promise: Promise<PlanData> }>();
const plansCache = new Map<string, { at: number; promise: Promise<TestPlan[]> }>();
const keyOf = (cfg: AzureConfig) => `${cfg.org.toLowerCase()}/${cfg.project.toLowerCase()}`;

function cachedLoad<T>(
  map: Map<string, { at: number; promise: Promise<T> }>,
  key: string,
  load: () => Promise<T>,
  force: boolean,
): Promise<T> {
  const hit = map.get(key);
  if (hit && !force && Date.now() - hit.at < TTL_MS) return hit.promise;
  const entry = { at: Date.now(), promise: load() };
  map.set(key, entry);
  entry.promise.catch(() => {
    if (map.get(key) === entry) map.delete(key);
  });
  return entry.promise;
}

const pct = (n: number) => `${Math.round(n * 100)} %`;
const fmtDay = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function Tests() {
  const config = useStore((s) => s.config);
  const envPat = useStore((s) => s.envPat);
  const eff = useMemo(() => resolveConfig(config, envPat), [config, envPat]);

  const [plans, setPlans] = useState<TestPlan[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [data, setData] = useState<Map<number, PlanData>>(new Map());
  const [loadingIds, setLoadingIds] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  // "↻ actualizar" fuerza volver a leer en la próxima carga (y sólo en esa)
  const forceRef = useRef(false);
  const [showList, setShowList] = useState<"failed" | "blocked" | null>(null);

  // Planes del proyecto
  useEffect(() => {
    if (!eff || !eff.pat) return;
    let alive = true;
    cachedLoad(plansCache, keyOf(eff), () => getTestPlans(eff), forceRef.current)
      .then((p) => alive && setPlans(relevantPlans(p)))
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
  }, [eff, nonce]);

  const regressions = useMemo(() => (plans ?? []).filter(isRegression), [plans]);
  const plan = (plans ?? []).find((p) => p.id === picked) ?? regressions[0] ?? plans?.[0];
  const trendPlans = useMemo(() => regressions.slice(0, TREND_PLANS), [regressions]);

  const loadPlan = useCallback(
    (id: number, force: boolean) => {
      if (!eff || !eff.pat) return;
      setLoadingIds((s) => new Set(s).add(id));
      cachedLoad(planCache, `${keyOf(eff)}/${id}`, () => getPlanPoints(eff, id), force)
        .then((d) => setData((m) => new Map(m).set(id, d)))
        .catch((e) => setError(errText(e)))
        .finally(() =>
          setLoadingIds((s) => {
            const n = new Set(s);
            n.delete(id);
            return n;
          }),
        );
    },
    [eff],
  );

  // El plan elegido primero, después los de la tendencia
  useEffect(() => {
    if (!plan) return;
    const force = forceRef.current;
    forceRef.current = false;
    setError(null);
    loadPlan(plan.id, force);
    for (const p of trendPlans) if (p.id !== plan.id) loadPlan(p.id, force);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id, trendPlans, loadPlan, nonce]);

  const refresh = () => {
    forceRef.current = true;
    setNonce((n) => n + 1);
  };

  const current = plan ? data.get(plan.id) : undefined;
  const counts = useMemo(() => (current ? countPoints(current.points) : null), [current]);
  const suites = useMemo(() => (current ? bySuite(current.points, current.suites) : []), [current]);
  const testers = useMemo(() => (current ? byTester(current.points) : []), [current]);
  const runners = useMemo(() => (current ? byRunner(current.points) : []), [current]);
  const listed = useMemo(
    () => (current && showList ? current.points.filter((p) => outcomeGroup(p.outcome) === showList) : []),
    [current, showList],
  );

  const openCase = (id: number) => {
    if (config) void openUrl(`https://dev.azure.com/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/_workitems/edit/${id}`);
  };

  if (!eff || !eff.pat) return <p className="p-6 text-sm text-slate-500">No hay conexión configurada.</p>;
  if (error && !plans) return <p className="p-6 text-sm text-red-400">No se pudieron leer los planes de prueba: {error}</p>;
  if (!plans) return <p className="p-6 text-sm text-slate-500">Leyendo planes de prueba…</p>;
  if (!plan) return <p className="p-6 text-sm text-slate-500">No hay planes de REGRESION ni de TESTS Iteración en el proyecto.</p>;

  const loading = loadingIds.has(plan.id);
  const planVersion = versionOf(plan.name) ?? versionOf(plan.iteration ? lastPathSegment(plan.iteration) : undefined);
  const runSince = current ? firstRunDay(current.points) : null;
  const exec = counts ? executed(counts) : 0;
  const crowded = testers.find((t) => t.name !== "Sin asignar" && t.share > SHARE_WARN);

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500"
            value={plan.id}
            onChange={(e) => {
              setPicked(Number(e.target.value));
              setShowList(null);
            }}
          >
            {plans.slice(0, 30).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.id === regressions[0]?.id ? " (última regresión)" : ""}
              </option>
            ))}
          </select>
          <span className="text-sm text-slate-400">
            {counts
              ? `${counts.total} casos · ${suites.length} módulos${plan.iteration ? ` · ${lastPathSegment(plan.iteration)}` : ""}`
              : ""}
          </span>
          <span className="ml-auto flex items-center gap-3 text-xs text-slate-500">
            {loading && "Leyendo resultados…"}
            {error && <span className="text-red-400">{error}</span>}
            <button onClick={refresh} className="text-slate-400 hover:text-slate-200" disabled={loading}>
              ↻ actualizar
            </button>
          </span>
        </div>

        {!counts ? (
          <p className="text-sm text-slate-500">{loading ? "Leyendo resultados del plan…" : "Sin datos del plan."}</p>
        ) : counts.total === 0 ? (
          <p className="text-sm text-slate-500">El plan no tiene casos de prueba.</p>
        ) : (
          <>
            <Section title="Ejecución" hint="resultado de la última corrida de cada caso" cols={5}>
              <Tile
                label="Ejecutado"
                value={pct(exec / counts.total)}
                tone="neutral"
                context={`${exec} de ${counts.total} casos`}
              />
              <Tile
                label="Pasados"
                value={exec ? pct(counts.passed / exec) : "—"}
                tone={exec ? (counts.passed / exec >= 0.95 ? "good" : counts.passed / exec >= 0.85 ? "warn" : "bad") : "neutral"}
                context={exec ? `${counts.passed} de ${exec} ejecutados` : "todavía no se ejecutó nada"}
                help="Sobre los casos ejecutados. Verde desde 95 %, ámbar desde 85 %."
              />
              <Tile
                label="Fallados"
                value={String(counts.failed)}
                tone={counts.failed > 0 ? "bad" : exec ? "good" : "neutral"}
                context={counts.failed > 0 ? "casos con la última corrida fallada" : "ninguno"}
                onClick={counts.failed > 0 ? () => setShowList((v) => (v === "failed" ? null : "failed")) : undefined}
                active={showList === "failed"}
              />
              <Tile
                label="Bloqueados"
                value={String(counts.blocked)}
                tone={counts.blocked > 0 ? "warn" : "neutral"}
                context={counts.blocked > 0 ? "no se pudieron probar" : "ninguno"}
                onClick={counts.blocked > 0 ? () => setShowList((v) => (v === "blocked" ? null : "blocked")) : undefined}
                active={showList === "blocked"}
              />
              <Tile
                label="Sin correr"
                value={String(counts.notRun)}
                tone="neutral"
                context={
                  !runSince
                    ? "todavía no se ejecutó nada"
                    : counts.notRun === 0
                      ? `completo · arrancó el ${fmtDay(runSince)}`
                      : `ejecutando desde el ${fmtDay(runSince)}`
                }
              />
            </Section>

            {showList && listed.length > 0 && (
              <div className={`bg-slate-900 border rounded-xl p-4 ${showList === "failed" ? "border-rose-800/70" : "border-amber-700/60"}`}>
                <div className="flex items-center mb-2">
                  <h3 className="text-sm font-semibold text-slate-300">
                    {showList === "failed" ? "Fallados" : "Bloqueados"} · click para abrir el caso en Azure DevOps
                  </h3>
                  <button onClick={() => setShowList(null)} className="ml-auto text-xs text-slate-500 hover:text-slate-300">
                    cerrar ✕
                  </button>
                </div>
                <ul className="space-y-1">
                  {listed.map((p) => (
                    <li key={p.id}>
                      <button
                        onClick={() => openCase(p.testCaseId)}
                        className="w-full flex items-center gap-3 text-left rounded-lg px-2 py-1 text-sm hover:bg-slate-800"
                      >
                        <span className="text-slate-500 tabular-nums">{p.testCaseId}</span>
                        <span className="text-slate-300 truncate flex-1" title={p.testCaseName}>
                          {p.testCaseName}
                        </span>
                        <span className="text-xs text-slate-400 shrink-0">{p.suiteName}</span>
                        <span className="text-xs text-slate-500 shrink-0 w-40 truncate text-right">
                          {p.runBy ?? p.tester ?? "sin asignar"}
                        </span>
                        <span className="text-xs text-slate-500 shrink-0 w-12 text-right">{p.runDate ? fmtDay(p.runDate) : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <h3 className="text-sm font-semibold text-slate-300 mb-3">Por módulo</h3>
                <div className="space-y-1.5">
                  {suites.map((s) => (
                    <div key={s.name} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2 text-xs">
                      <span className="text-slate-400 truncate" title={s.name}>
                        {s.name}
                      </span>
                      <StackBar c={s.counts} />
                      <span className="text-right text-slate-500 tabular-nums">{pct(executed(s.counts) / s.counts.total)}</span>
                    </div>
                  ))}
                </div>
                <Legend />
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <h3 className="text-sm font-semibold text-slate-300 mb-3">Distribución por tester</h3>
                <div className="space-y-2.5">
                  {testers.map((t) => (
                    <div key={t.name} className="text-xs">
                      <div className="flex items-baseline justify-between gap-2 mb-1">
                        <span className="text-slate-300 truncate">{t.name}</span>
                        <span className="shrink-0">
                          <span className="text-slate-100 font-semibold tabular-nums">{pct(t.share)}</span>
                          <span className="text-slate-500">
                            {" "}
                            · {t.counts.total} casos · {executed(t.counts)} ejecutados
                          </span>
                        </span>
                      </div>
                      <div className="h-2 rounded bg-slate-800 overflow-hidden">
                        <div className="h-full bg-violet-400/80" style={{ width: `${t.share * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
                {crowded && (
                  <p className="mt-3 text-xs text-amber-300">
                    ! {crowded.name} concentra el {pct(crowded.share)} de los casos
                  </p>
                )}
              </div>
            </div>

            {runners.some((r) => r.executed > 0) && <RunnersCard rows={runners} />}
          </>
        )}

        {trendPlans.length > 1 && (
          <Section title="Tendencia de las regresiones" hint="% pasados sobre lo ejecutado" cols={5}>
            {[...trendPlans].reverse().map((p) => {
              const d = data.get(p.id);
              const c: Counts | null = d ? countPoints(d.points) : null;
              const ex = c ? executed(c) : 0;
              // Sólo la última regresión puede estar en curso; en las anteriores lo
              // que quedó sin correr se muestra como tal
              const running = c ? p.id === regressions[0]?.id && c.notRun > 0 : false;
              return (
                <Tile
                  key={p.id}
                  label={p.name.replace(/^\s*regresi[oó]n\s*/i, "")}
                  value={!c ? "…" : ex ? pct(c.passed / ex) : "—"}
                  tone={!c || !ex ? "neutral" : trendTone(c.passed / ex)}
                  context={
                    !c
                      ? "leyendo…"
                      : running
                        ? `en curso · ${pct(ex / (c.total || 1))} ejecutado`
                        : [
                            c.failed && plural(c.failed, "fallado"),
                            c.blocked && plural(c.blocked, "bloqueado"),
                            c.notRun && `${c.notRun} sin correr`,
                          ]
                            .filter(Boolean)
                            .join(" · ") || `${c.total} casos, todos pasados`
                  }
                />
              );
            })}
          </Section>
        )}

        {planVersion && (
          <ErrorBoundary label="Cierre de la versión">
            <VersionClosePanel version={planVersion} />
          </ErrorBoundary>
        )}

        <ErrorBoundary label="Testing del sprint">
          <SprintTestingPanel />
        </ErrorBoundary>
      </div>
    </div>
  );
}

/** Tendencia: 97 % o más verde, 95–96 % ámbar, menos de 95 % rojo (sobre el % que se muestra, redondeado) */
function trendTone(passedShare: number): "good" | "warn" | "bad" {
  const p = Math.round(passedShare * 100);
  return p >= 97 ? "good" : p >= 95 ? "warn" : "bad";
}

const SEGMENTS: { key: keyof Counts; cls: string; label: string }[] = [
  { key: "passed", cls: "bg-emerald-500", label: "pasado" },
  { key: "failed", cls: "bg-rose-500", label: "fallado" },
  { key: "blocked", cls: "bg-amber-400", label: "bloqueado" },
  { key: "other", cls: "bg-slate-400", label: "otro" },
  { key: "notRun", cls: "bg-slate-700", label: "sin correr" },
];

function StackBar({ c }: { c: Counts }) {
  return (
    <div className="flex h-2.5 gap-0.5 rounded overflow-hidden">
      {SEGMENTS.filter((s) => c[s.key] > 0).map((s) => (
        <div key={s.key} className={s.cls} style={{ flex: c[s.key] }} title={`${c[s.key]} ${s.label}`} />
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-3 mt-3 text-[11px] text-slate-500">
      {SEGMENTS.filter((s) => s.key !== "other").map((s) => (
        <span key={s.key} className="flex items-center gap-1">
          <span className={`inline-block w-2 h-2 rounded-sm ${s.cls}`} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** Quién completó los casos del plan, contra lo que tenía asignado */
function RunnersCard({ rows }: { rows: ReturnType<typeof byRunner> }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
      <h3 className="text-sm font-semibold text-slate-300 mb-3">Quién ejecutó</h3>
      <div className="grid grid-cols-[10rem_1fr_5rem_5rem] gap-x-3 gap-y-2 items-center text-xs">
        <span className="text-slate-500">Persona</span>
        <span className="text-slate-500">Parte de lo ejecutado</span>
        <span className="text-slate-500 text-right">Asignados</span>
        <span className="text-slate-500 text-right">Ejecutó</span>
        {rows.map((r) => (
          <div key={r.name} className="contents">
            <span className="text-slate-300 truncate" title={r.name}>
              {r.name}
            </span>
            <div className="flex items-center gap-2">
              <div className="h-2 flex-1 rounded bg-slate-800 overflow-hidden">
                <div className="h-full bg-sky-400/80" style={{ width: `${r.share * 100}%` }} />
              </div>
              <span className="w-10 text-right text-slate-100 tabular-nums">{r.executed ? pct(r.share) : "—"}</span>
            </div>
            <span className="text-right text-slate-400 tabular-nums">{r.assigned || "—"}</span>
            <span className="text-right text-slate-100 tabular-nums">{r.executed || "—"}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-slate-500">
        Ejecutó: casos cuyo último resultado (pasado, fallado, bloqueado…) cargó esa persona, aunque estuvieran asignados a
        otro.
      </p>
    </div>
  );
}
