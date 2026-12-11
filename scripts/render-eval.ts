// Rewrites the README's generated blocks from data, so no figure in them is typed by hand:
// - the opening figure, from Netlify's 2026 paper (src/data/netlify-2026.json)
// - the marking eval tables: the first full run in eval/ and the latest run of the marker
//   the app ships (MARKER in server/board.ts), plus a line for every full run
//
//   node scripts/render-eval.ts

import { readdir, readFile, writeFile } from "node:fs/promises";
import { MARKER } from "../server/board.ts";
import type { Summary } from "./eval-summary.ts";

interface Run {
  file: string;
  at: string;
  marker: string;
  rescoredFrom?: string;
  summary: Summary;
  results: { id: string; expected: string; got: string }[];
}

const files = (await readdir("eval")).filter((f) => /^results-.*\.json$/.test(f) && !f.includes("partial"));
const runs: Run[] = [];
for (const f of files) runs.push({ file: `eval/${f}`, ...JSON.parse(await readFile(`eval/${f}`, "utf8")) });
runs.sort((a, b) => a.at.localeCompare(b.at));
if (runs.length < 1) throw new Error("no eval runs in eval/");
const baseline = runs[0];
const shipped = runs.filter((r) => r.marker === MARKER);
if (!shipped.length) throw new Error(`no full eval run for the shipped marker ${MARKER}`);
const final = shipped[shipped.length - 1];

function table(run: Run): string {
  const c = run.summary.confusion;
  const rows = (["kept", "partly", "faded"] as const).map((e) => `| ${e} | ${c[e].kept} | ${c[e].partly} | ${c[e].faded} |`);
  return ["| expected \\ marked | kept | partly | faded |", "|---|---|---|---|", ...rows].join("\n");
}

function line(run: Run): string {
  const s = run.summary;
  const passed = s.wrongSpecificPassed.length;
  return `**${run.marker}**: ${s.core.correct} of ${s.core.n} core cases right, ${s.all.correct} of ${s.all.n} with the edge cases; ${passed === 0 ? "no wrong specific got through" : `${passed} wrong specific${passed === 1 ? "" : "s"} marked kept or partly`}. Results: [\`${run.file}\`](${run.file})${run.rescoredFrom ? `, the same marker calls as [\`${run.rescoredFrom}\`](${run.rescoredFrom}) under a stricter rule` : ""}.`;
}

const misses = final.results.filter((r) => r.got !== r.expected).map((r) => `\`${r.id}\` (expected ${r.expected}, marked ${r.got})`);
const history = runs
  .map((r) => `${r.marker} ${r.summary.core.correct}/${r.summary.core.n}${r.summary.wrongSpecificPassed.length ? ` (${r.summary.wrongSpecificPassed.length} wrong specifics through)` : ""}${r === final ? " **shipped**" : ""}`)
  .join(" · ");
const evalBlock = [
  `Every full run, core cases right: ${history}.`,
  "",
  line(baseline),
  "",
  table(baseline),
  "",
  line(final),
  "",
  table(final),
  "",
  misses.length ? `Still wrong: ${misses.join(", ")}.` : "Every case marked as expected.",
].join("\n");

const snap = JSON.parse(await readFile("src/data/netlify-2026.json", "utf8"));
const st = snap.paper.stats;
const tried = st.drafted - st.rejectedShape - st.quoteMissing - st.dropped;
const figureBlock = `${st.struckBlind} of the ${tried} questions the board drafted about Netlify's own 2026 posts could be answered by a model that never read them. Desk 26 throws those out and asks you the rest.`;

let readme = await readFile("README.md", "utf8");
for (const [name, body] of [
  ["figure", figureBlock],
  ["eval", evalBlock],
] as const) {
  const re = new RegExp(`(<!-- desk26:${name} -->)[\\s\\S]*?(<!-- /desk26:${name} -->)`);
  if (!re.test(readme)) throw new Error(`README.md has no desk26:${name} block`);
  readme = readme.replace(re, `$1\n${body}\n$2`);
}
await writeFile("README.md", readme);
console.log(`README.md: figure from the paper, eval ${baseline.marker} -> ${final.marker}`);
