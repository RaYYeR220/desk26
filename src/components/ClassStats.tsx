import { useEffect, useState } from "react";
import { api, type ClassStats } from "../api.ts";
import { plural } from "../lib/format.ts";

export type ClassState = { kind: "loading" } | { kind: "ok"; stats: ClassStats } | { kind: "error"; message: string };

export function useClass(paperId: string | undefined, refresh = 0): ClassState {
  const [state, setState] = useState<ClassState>({ kind: "loading" });
  useEffect(() => {
    if (!paperId) return;
    let live = true;
    api.classStats(paperId).then(
      (stats) => live && setState({ kind: "ok", stats }),
      (e: Error) => live && setState({ kind: "error", message: e.message }),
    );
    return () => {
      live = false;
    };
  }, [paperId, refresh]);
  return state;
}

/** Everyone who sat this paper, as numbers: no names, no answers. */
export function ClassPanel({ state, title = "The class", empty }: { state: ClassState; title?: string; empty?: string }) {
  return (
    <div className="panel classp" aria-live="polite">
      <div className="classp-h">
        <span>{title}</span>
        <span className="mono muted">live</span>
      </div>
      {state.kind === "loading" && (
        <div className="classp-body" aria-busy="true">
          <span className="sk" style={{ width: "60%", height: 34 }} />
          <span className="sk" style={{ width: "90%", height: 14, marginTop: 16 }} />
          <span className="sk" style={{ width: "70%", height: 14, marginTop: 8 }} />
        </div>
      )}
      {state.kind === "error" && <p className="classp-body muted">Couldn't load the class just now: {state.message}</p>}
      {state.kind === "ok" && state.stats.sittings === 0 && <p className="classp-body">{empty ?? "No one has sat it yet. The class average appears after the first sitting."}</p>}
      {state.kind === "ok" && state.stats.sittings > 0 && <ClassBody stats={state.stats} />}
    </div>
  );
}

function ClassBody({ stats }: { stats: ClassStats }) {
  const hardest = stats.perQuestion.find((q) => q.questionId === stats.hardest);
  return (
    <div className="classp-body">
      <div className="figs">
        <div className="fig">
          <b>{stats.sittings}</b>
          <span>{stats.sittings === 1 ? "sitting" : "sittings"}</span>
        </div>
        <div className="fig on">
          <b>{stats.averageKeptPct}%</b>
          <span>average kept</span>
        </div>
      </div>
      {hardest && hardest.keptRate !== null && (
        <div className="hardest">
          <p className="mono muted">
            Hardest · question {hardest.n} · kept rate {Math.round(hardest.keptRate * 100)}% across {plural(stats.sittings, "sitting")}
          </p>
          <p className="hq-text">{hardest.question}</p>
        </div>
      )}
    </div>
  );
}
