import { useEffect, useState } from "react";
import { api, type Budget } from "../api.ts";
import { credits } from "../lib/format.ts";

export type BudgetState = { kind: "loading" } | { kind: "ok"; budget: Budget } | { kind: "error"; message: string };

export function useBudget(): BudgetState {
  const [state, setState] = useState<BudgetState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    api.budget().then(
      (budget) => live && setState({ kind: "ok", budget }),
      (e: Error) => live && setState({ kind: "error", message: e.message }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** The month's AI spend against the cap, as the ledger has it. */
export function BudgetMeter({ state, estimate }: { state: BudgetState; estimate?: number }) {
  if (state.kind === "loading") {
    return (
      <div className="meter" aria-busy="true">
        <span className="sk" style={{ width: 260, height: 13 }} />
        <span className="meter-bar" />
      </div>
    );
  }
  if (state.kind === "error") return <div className="meter muted">Couldn't read this month's budget: {state.message}</div>;
  const { spentCredits, capCredits, open, markingOpen } = state.budget;
  const used = Math.min(1, spentCredits / capCredits);
  const next = estimate ? Math.min(1 - used, estimate / capCredits) : 0;
  const status = open ? "desk open" : markingOpen ? "closed for new papers" : "closed for the month";
  return (
    <div className="meter">
      <p>
        {estimate !== undefined && open ? (
          <>
            About <b className="mono">{credits(estimate)}</b> credits of this month's <b className="mono">{capCredits}</b> ·{" "}
          </>
        ) : (
          <>
            <b className="mono">{credits(spentCredits)}</b> of this month's <b className="mono">{capCredits}</b> AI credits used ·{" "}
          </>
        )}
        <span className={open ? "ok" : "shut"}>{status}</span>
      </p>
      <span
        className="meter-bar"
        role="meter"
        aria-label="AI credits used this month"
        aria-valuemin={0}
        aria-valuemax={capCredits}
        aria-valuenow={Math.round(spentCredits * 100) / 100}
      >
        <i style={{ width: `${used * 100}%` }} />
        {next > 0 && <i className="next" style={{ left: `${used * 100}%`, width: `${next * 100}%` }} />}
      </span>
    </div>
  );
}
