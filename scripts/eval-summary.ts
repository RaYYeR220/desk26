import type { Verdict } from "../server/types.ts";

export interface EvalCase {
  id: string;
  questionId: string;
  group: "core" | "edge";
  expected: Verdict;
  answer: string;
  note?: string;
}

export interface CaseResult extends EvalCase {
  got: Verdict | "error";
  choice: Verdict | null;
  probabilities: Partial<Record<Verdict, number>>;
  confidence: number | null;
  checks?: Record<string, number>;
  marker: string;
  credits: number;
  error?: string;
}

type Row = Record<Verdict | "error", number>;

export interface Summary {
  core: { n: number; correct: number };
  all: { n: number; correct: number };
  /** Rows: the expected verdict; columns: what the marker gave. */
  confusion: Record<Verdict, Row>;
  /** Wrong-specific cases (expected faded in the core set) that were marked kept or partly. */
  wrongSpecificPassed: string[];
  credits: number;
}

export function summarize(results: CaseResult[]): Summary {
  const row = (): Row => ({ kept: 0, partly: 0, faded: 0, error: 0 });
  const confusion = { kept: row(), partly: row(), faded: row() };
  for (const r of results) confusion[r.expected][r.got]++;
  const core = results.filter((r) => r.group === "core");
  return {
    core: { n: core.length, correct: core.filter((r) => r.got === r.expected).length },
    all: { n: results.length, correct: results.filter((r) => r.got === r.expected).length },
    confusion,
    wrongSpecificPassed: core.filter((r) => r.expected === "faded" && (r.got === "kept" || r.got === "partly")).map((r) => r.id),
    credits: Math.round(results.reduce((s, r) => s + r.credits, 0) * 1e4) / 1e4,
  };
}
