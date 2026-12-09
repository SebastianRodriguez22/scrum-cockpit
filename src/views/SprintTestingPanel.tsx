// Testing del sprint: quién tomó cada US / Bug para probar, quién lo aprobó,
// devoluciones, verificación post-merge y tiempo en Testing (ver lib/testing.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { resolveConfig, useStore } from "../store/useStore";
import type { WorkItem } from "../types";
import type { WorkItemUpdate } from "../lib/azureDevOps";
import { useWindowedItems } from "../lib/useWindowedItems";
import { useSprintDates } from "../lib/useSprintDates";
import { phaseOf } from "../lib/velocity";
import { fetchUpdates } from "../lib/leadTime";
import { isFlowItem } from "../lib/kpis";
import { lastPathSegment } from "../lib/format";
import { summarizeTesters, trackTesting, type TestingTrack } from "../lib/testing";
import { Section, Tile } from "../components/Kpi";
import { ItemRow } from "./Metrics";

const SHARE_WARN = 0.5;
type ListKind = "returns" | "postFail" | "noTest" | "inTesting" | "all";

const pct = (n: number) => `${Math.round(n * 100)} %`;
const fmtDays = (d: number) => (d < 1 ? "< 1 día" : `${d.toFixed(d < 10 ? 1 : 0).replace(".", ",")} días`);
const fmtDay = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const first = (name?: string) => name?.split(" ")[0] ?? "—";

export default function SprintTestingPanel() {
  const windowed = useWindowedItems();
  const iterations = useStore((s) => s.iterations);
  const config = useStore((s) => s.config);
  const envPat = useStore((s) => s.envPat);
  const datesOf = useSprintDates();
  const [picked, setPicked] = useState<string | null>(null);
  const [list, setList] = useState<ListKind | null>(null);
  const now = Date.now();

  const sprints = useMemo(() => {
    const groups = new Map<string, WorkItem[]>();
    for (const it of windowed) {
      if (!it.iterationPath || !isFlowItem(it)) continue;
      const arr = groups.get(it.iterationPath);
      if (arr) arr.push(it);
      else groups.set(it.iterationPath, [it]);
    }
    return [...groups.entries()]
      .flatMap(([path, items]) => {
        const d = datesOf(path);
        return d?.start && d?.finish ? [{ path, label: lastPathSegment(path), start: d.start, finish: d.finish, items }] : [];
      })
      .sort((a, b) => b.start.localeCompare(a.start));
  }, [windowed, datesOf]);

  const currentPath = iterations.find((it) => it.attributes?.timeFrame === "current")?.path;
  const sprint =
    sprints.find((s) => s.path === picked) ??
    sprints.find((s) => s.path.toLowerCase() === currentPath?.toLowerCase()) ??
    sprints.find((s) => phaseOf(s.start, s.finish, now) !== "future") ??
    sprints[0];

  const [updates, setUpdates] = useState<Map<number, WorkItemUpdate[]>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadingRef = useRef(false);
  const items = sprint?.items;
  useEffect(() => {
    if (!items || loadingRef.current) return;
    const missing = items.filter((it) => !updates.has(it.id));
    if (missing.length === 0) return;
    const eff = resolveConfig(config, envPat);
    if (!eff || !eff.pat) return;
    loadingRef.current = true;
    setError(null);
    setProgress({ done: 0, total: missing.length });
    fetchUpdates(eff, missing, (done, total) => setProgress({ done, total }))
      .then((f) => setUpdates((p) => new Map([...p, ...f])))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        loadingRef.current = false;
        setProgress(null);
      });
  }, [items, updates, config, envPat]);

  const ready = !!items && items.every((it) => updates.has(it.id));
  const rows = useMemo(() => {
    if (!items || !ready) return [];
    return items
      .map((it) => ({ item: it, t: trackTesting(updates.get(it.id)!, it.createdDate) }))
      .filter((r) => r.t.tested || r.t.mergedWithoutTest);
  }, [items, ready, updates]);
  const testers = useMemo(() => summarizeTesters(rows.map((r) => r.t)), [rows]);

  if (!sprint) return null;

  const openItem = (id: number) => {
    if (config) void openUrl(`https://dev.azure.com/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/_workitems/edit/${id}`);
  };
  const toggle = (k: ListKind) => setList((v) => (v === k ? null : k));

  const taken = rows.filter((r) => r.t.takenAt !== undefined);
  const withReturns = rows.filter((r) => r.t.returns.length > 0);
  const totalReturns = withReturns.reduce((s, r) => s + r.t.returns.length, 0);
  const postFail = rows.filter((r) => r.t.postMerge?.result === "failed");
  const noTest = rows.filter((r) => r.t.mergedWithoutTest);
  const inTesting = rows.filter((r) => r.t.inTestingNow);
  const crowded = testers.find((t) => t.share > SHARE_WARN && t.taken >= 4);

  const listed =
    list === "returns"
      ? withReturns
      : list === "postFail"
        ? postFail
        : list === "noTest"
          ? noTest
          : list === "inTesting"
            ? inTesting
            : list === "all"
              ? rows
              : [];
  const listTitle: Record<ListKind, string> = {
    returns: "Devueltos a desarrollo",
    postFail: "Fallas después del merge",
    noTest: "Mergeados sin prueba previa",
    inTesting: "En Testing ahora",
    all: "Todos los items que pasaron por testing",
  };

  return (
    <div className="space-y-4 pt-2">
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-800 pt-5">
        <h2 className="text-base font-semibold text-slate-200">Testing del sprint</h2>
        <select
          className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500"
          value={sprint.path}
          onChange={(e) => {
            setPicked(e.target.value);
            setList(null);
          }}
        >
          {sprints.map((s) => (
            <option key={s.path} value={s.path}>
              {s.label}
              {phaseOf(s.start, s.finish, now) === "current" ? " (actual)" : ""}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">US y Bugs · según quién movió la tarjeta en el tablero</span>
        <span className="ml-auto text-xs text-slate-500">
          {progress && `Leyendo historial ${progress.done}/${progress.total}…`}
          {error && <span className="text-red-400">{error}</span>}
        </span>
      </div>

      {!ready ? (
        <p className="text-sm text-slate-500">Leyendo historial de los items del sprint…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-slate-500">Ningún item del sprint pasó por Testing todavía.</p>
      ) : (
        <>
          <Section title="Resumen" hint="click en una tarjeta para ver los items" cols={5}>
            <Tile
              label="Tomados para testing"
              value={String(taken.length)}
              tone="neutral"
              context={`de ${sprint.items.length} US y Bugs`}
              onClick={() => toggle("all")}
              active={list === "all"}
            />
            <Tile
              label="En Testing ahora"
              value={String(inTesting.length)}
              tone="neutral"
              context="items"
              onClick={inTesting.length ? () => toggle("inTesting") : undefined}
              active={list === "inTesting"}
            />
            <Tile
              label="Devueltos a desarrollo"
              value={String(withReturns.length)}
              tone={withReturns.length ? "warn" : "good"}
              context={withReturns.length ? `items · ${totalReturns} devoluciones en total` : "ninguno"}
              help="De Testing a Active, Bug fixing, New, In Progress o Devuelto, antes del merge."
              onClick={withReturns.length ? () => toggle("returns") : undefined}
              active={list === "returns"}
            />
            <Tile
              label="Fallas post-merge"
              value={String(postFail.length)}
              tone={postFail.length ? "bad" : "good"}
              context="volvieron a desarrollo después de Merge"
              onClick={postFail.length ? () => toggle("postFail") : undefined}
              active={list === "postFail"}
            />
            <Tile
              label="Sin prueba previa"
              value={String(noTest.length)}
              tone={noTest.length ? "warn" : "good"}
              context="llegaron a Merge sin pasar por Testing ni To merge"
              onClick={noTest.length ? () => toggle("noTest") : undefined}
              active={list === "noTest"}
            />
          </Section>

          {list && listed.length > 0 && (
            <div className="bg-slate-900 border border-slate-700 rounded-xl p-4">
              <div className="flex items-center mb-2">
                <h3 className="text-sm font-semibold text-slate-300">
                  {listTitle[list]} · click para abrir en Azure DevOps
                </h3>
                <button onClick={() => setList(null)} className="ml-auto text-xs text-slate-500 hover:text-slate-300">
                  cerrar ✕
                </button>
              </div>
              <div className="grid grid-cols-[1fr_7rem_7rem_5rem_8rem_5rem] gap-x-3 px-2 pb-1 text-[11px] text-slate-500">
                <span>Item</span>
                <span>Tomó</span>
                <span>Aprobó</span>
                <span className="text-right">Devoluc.</span>
                <span>Post-merge</span>
                <span className="text-right">En Testing</span>
              </div>
              <ul className="space-y-0.5">
                {listed.map(({ item, t }) => (
                  <li key={item.id}>
                    <button
                      onClick={() => openItem(item.id)}
                      className="w-full grid grid-cols-[1fr_7rem_7rem_5rem_8rem_5rem] gap-x-3 items-center text-left rounded-lg px-2 py-1 text-xs hover:bg-slate-800"
                    >
                      <div className="min-w-0">
                        <ItemRow item={item} />
                      </div>
                      <span className="text-slate-300 truncate" title={t.takenBy}>
                        {t.takenBy ? `${first(t.takenBy)} ${t.takenAt ? fmtDay(t.takenAt) : ""}` : "—"}
                      </span>
                      <span className="text-slate-400 truncate" title={t.approvedBy}>
                        {t.approvedBy ? `${first(t.approvedBy)} ${t.approvedAt ? fmtDay(t.approvedAt) : ""}` : "—"}
                      </span>
                      <span className={`text-right tabular-nums ${t.returns.length ? "text-amber-300" : "text-slate-500"}`}>
                        {t.returns.length || "—"}
                      </span>
                      <PostMergeCell t={t} />
                      <span className="text-right text-slate-400 tabular-nums">
                        {fmtDays(t.testingDays)}
                        {t.inTestingNow ? " ●" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-slate-300 mb-3">Por tester</h3>
            <div className="grid grid-cols-[10rem_1fr_4rem_5rem_5rem_5rem_6rem] gap-x-3 gap-y-2 items-center text-xs">
              <span className="text-slate-500">Persona</span>
              <span className="text-slate-500">Distribución de lo tomado</span>
              <span className="text-slate-500 text-right">Tomó</span>
              <span className="text-slate-500 text-right">Aprobó</span>
              <span className="text-slate-500 text-right">Devolvió</span>
              <span className="text-slate-500 text-right">Post-merge</span>
              <span className="text-slate-500 text-right">Mediana Testing</span>
              {testers.map((r) => (
                <TesterRow key={r.name} r={r} />
              ))}
            </div>
            {crowded && (
              <p className="mt-3 text-xs text-amber-300">
                ! {crowded.name} tomó el {pct(crowded.share)} de lo que se probó en el sprint
              </p>
            )}
            <p className="mt-3 text-[11px] text-slate-500">
              Tomó: quien lo pasó de Ready for test a Testing (si entró a Testing desde otro estado, quien lo sacó de
              Testing). Aprobó: quien lo pasó a To merge desde Testing o Ready for test, o de Testing directo a Merge.
              Devolvió: de Testing a desarrollo antes del merge. Post-merge: quien lo volvió a probar después de Merge
              (Merge → Testing; cerrarlo directo de Merge a Closed no cuenta).
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function TesterRow({ r }: { r: ReturnType<typeof summarizeTesters>[number] }) {
  return (
    <>
      <span className="text-slate-300 truncate" title={r.name}>
        {r.name}
      </span>
      <div className="flex items-center gap-2">
        <div className="flex-1 h-2 rounded bg-slate-800 overflow-hidden">
          <div className="h-full bg-violet-400/80" style={{ width: `${r.share * 100}%` }} />
        </div>
        <span className="w-9 text-right text-slate-100 font-semibold tabular-nums">{r.taken ? pct(r.share) : ""}</span>
      </div>
      <span className="text-right tabular-nums text-slate-200">{r.taken || "—"}</span>
      <span className="text-right tabular-nums text-slate-300">{r.approved || "—"}</span>
      <span className={`text-right tabular-nums ${r.returns ? "text-amber-300" : "text-slate-500"}`}>{r.returns || "—"}</span>
      <span className="text-right tabular-nums text-slate-300">{r.postMerge || "—"}</span>
      <span className="text-right tabular-nums text-slate-400">{r.medianDays != null ? fmtDays(r.medianDays) : "—"}</span>
    </>
  );
}

function PostMergeCell({ t }: { t: TestingTrack }) {
  if (!t.postMerge) return <span className="text-slate-500">—</span>;
  const res =
    t.postMerge.result === "closed"
      ? { txt: "pasó", cls: "text-emerald-300" }
      : t.postMerge.result === "failed"
        ? { txt: "falló", cls: "text-rose-300" }
        : { txt: "en curso", cls: "text-slate-400" };
  return (
    <span className="truncate">
      <span className="text-slate-300">{first(t.postMerge.by)}</span> <span className={res.cls}>{res.txt}</span>
    </span>
  );
}
