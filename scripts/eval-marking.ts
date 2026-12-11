// Runs the real marker on a deployed Desk 26 against the pre-registered cases in
// eval/marking-cases.json and writes eval/results-<date>-<marker>.json.
//
//   node --env-file=.env scripts/eval-marking.ts <baseUrl> [--only id,id]
//
// Needs SEED_TOKEN (the eval endpoint is seed-only). Every call is booked on that deploy's ledger.

import { readFile, writeFile } from "node:fs/promises";
import { mapLimit } from "../server/util.ts";
import { summarize, type CaseResult, type EvalCase } from "./eval-summary.ts";

const args = process.argv.slice(2);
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

const pad = (s: string | number, n: number) => String(s).padEnd(n);
console.log(`\n${marker} on ${new URL(base).host}: ${results.length} cases, ${summary.credits.toFixed(4)} credits\n`);
console.log(`${pad("expected \\ got", 16)}${pad("kept", 8)}${pad("partly", 8)}${pad("faded", 8)}error`);
for (const e of ["kept", "partly", "faded"] as const) {
  const row = summary.confusion[e];
  console.log(`${pad(e, 16)}${pad(row.kept, 8)}${pad(row.partly, 8)}${pad(row.faded, 8)}${row.error}`);
}
console.log(`\ncore ${summary.core.correct}/${summary.core.n} · all ${summary.all.correct}/${summary.all.n} · wrong specifics passed: ${summary.wrongSpecificPassed.length ? summary.wrongSpecificPassed.join(", ") : "none"}`);
for (const r of results.filter((x) => x.got !== x.expected)) console.log(`  miss ${r.id}: expected ${r.expected}, got ${r.got}${r.error ? ` (${r.error})` : ""}`);
console.log(`\nwrote ${file}`);
