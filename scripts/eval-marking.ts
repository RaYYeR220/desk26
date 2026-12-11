// Runs the real marker on a deployed Desk 26 against the pre-registered cases in
// eval/marking-cases.json and writes eval/results-<date>-<marker>.json.
//
//   node --env-file=.env scripts/eval-marking.ts <baseUrl> [--only id,id]
//   node scripts/eval-marking.ts --rescore eval/results-<...>.json
//
// Needs SEED_TOKEN (the eval endpoint is seed-only). Every call is booked on that deploy's ledger.
//
// --rescore applies the current verdict rule (server/verdict.ts) to the checks a previous run
// recorded. Only valid when the marker's prompts are unchanged since that run: the Decisions
// API answers identical input identically, so a new run would return the same checks.

import { readFile, writeFile } from "node:fs/promises";
import { MARKER } from "../server/board.ts";
import { mapLimit } from "../server/util.ts";
import { fromChecks, type Checks } from "../server/verdict.ts";
import { summarize, type CaseResult, type EvalCase } from "./eval-summary.ts";

const args = process.argv.slice(2);

if (args[0] === "--rescore") {
  const from = args[1];
  const prev = JSON.parse(await readFile(from, "utf8")) as { results: CaseResult[]; base: string; paper: string };
  const results = prev.results.map((r) => {
    if (!r.checks) return r;
    const v = fromChecks(r.checks as unknown as Checks);
    return { ...r, got: v.verdict, choice: v.choice, probabilities: v.probabilities, confidence: v.confidence, marker: MARKER };
  });
  const summary = { ...summarize(results), credits: 0 };
  const file = `eval/results-${new Date().toISOString().slice(0, 10)}-${MARKER}.json`;
  await writeFile(
    file,
    JSON.stringify({ at: new Date().toISOString(), marker: MARKER, rescoredFrom: from, base: prev.base, paper: prev.paper, summary, results }, null, 2) + "\n",
  );
  report(results, summary, `${MARKER}, re-scored from ${from}`, file);
  process.exit(0);
}

const base = args.find((a) => /^https?:\/\//.test(a));
const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1].split(",")) : null;
const token = process.env.SEED_TOKEN ?? "";
if (!base || token.length < 24) {
  console.error("usage: SEED_TOKEN=... node scripts/eval-marking.ts <baseUrl> [--only id,id]");
  process.exit(1);
}

const spec = JSON.parse(await readFile("eval/marking-cases.json", "utf8")) as { paper: string; cases: EvalCase[] };
const cases = spec.cases.filter((c) => !only || only.has(c.id));

async function mark(c: EvalCase): Promise<CaseResult> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(new URL("/api/eval/mark", base), {
      method: "POST",
      headers: { "content-type": "application/json", "x-desk26-seed": token },
      body: JSON.stringify({ paperId: spec.paper, questionId: c.questionId, answer: c.answer }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      return { ...c, got: json.verdict, choice: json.choice ?? null, probabilities: json.probabilities, confidence: json.confidence, checks: json.checks, marker: json.marker, credits: json.credits ?? 0 };
    }
    // A timed-out call is a failure, not a verdict; it is retried once and then reported as such.
    if (res.status === 502 && attempt < 2) continue;
    return { ...c, got: "error", choice: null, probabilities: {}, confidence: null, marker: json.marker ?? "?", credits: 0, error: `${res.status} ${json.message ?? json.error ?? ""}`.trim() };
  }
}

const results = await mapLimit(cases, 4, mark);
const summary = summarize(results);
const marker = results.find((r) => r.marker && r.marker !== "?")?.marker ?? "unknown";
const day = new Date().toISOString().slice(0, 10);
const file = `eval/results-${day}-${marker}${only ? "-partial" : ""}.json`;
await writeFile(file, JSON.stringify({ at: new Date().toISOString(), marker, base: new URL(base).host, paper: spec.paper, summary, results }, null, 2) + "\n");

report(results, summary, `${marker} on ${new URL(base).host}: ${results.length} cases, ${summary.credits.toFixed(4)} credits`, file);

function report(results: CaseResult[], summary: ReturnType<typeof summarize>, title: string, file: string) {
  const pad = (s: string | number, n: number) => String(s).padEnd(n);
  console.log(`\n${title}\n`);
  console.log(`${pad("expected \\ got", 16)}${pad("kept", 8)}${pad("partly", 8)}${pad("faded", 8)}error`);
  for (const e of ["kept", "partly", "faded"] as const) {
    const row = summary.confusion[e];
    console.log(`${pad(e, 16)}${pad(row.kept, 8)}${pad(row.partly, 8)}${pad(row.faded, 8)}${row.error}`);
  }
  console.log(`\ncore ${summary.core.correct}/${summary.core.n} · all ${summary.all.correct}/${summary.all.n} · wrong specifics passed: ${summary.wrongSpecificPassed.length ? summary.wrongSpecificPassed.join(", ") : "none"}`);
  for (const r of results.filter((x) => x.got !== x.expected)) console.log(`  miss ${r.id}: expected ${r.expected}, got ${r.got}${r.error ? ` (${r.error})` : ""}`);
  console.log(`\nwrote ${file}`);
}
