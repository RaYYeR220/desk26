// Exports a deployed paper for inspection: its public view and its full event stream, with
// each question event joined to what the board knows privately (answer key, quote, blind
// answer). Reads with the Netlify CLI's login token; writes only the files you name.
//
//   node scripts/export-paper.ts <store> <paperId|alias> --paper <file.json> --events <file.json>

import { writeFileSync } from "node:fs";
import { publicPaper } from "../server/paper.ts";
import { PaperStore } from "../server/papers.ts";
import type { Paper, PaperEvent } from "../server/types.ts";
import { openStore } from "./blobs.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const [store, ref] = args;

/** Joins each question event to the candidate it's about. */
export function enrich(paper: Paper, events: PaperEvent[]) {
  return events.map((e) => {
    if (!("questionId" in e)) return e;
    const c = paper.candidates.find((x) => x.id === e.questionId);
    if (!c) return e;
    return {
      ...e,
      private: {
        question: c.question,
        kind: c.kind,
        answerKey: c.answerKey,
        quote: c.quote || null,
        blindAnswer: c.blindAnswer ?? null,
        blindProbability: c.blindProbability ?? null,
        finalState: c.state,
        onPaper: paper.questionIds.includes(c.id),
      },
    };
  });
}

async function main() {
  if (!store || !ref) {
    console.error("usage: node scripts/export-paper.ts <store> <paperId|alias> --paper <file> --events <file>");
    process.exit(2);
  }
  const papers = new PaperStore(await openStore(store));
  const paper = await papers.get(ref);
  if (!paper) throw new Error(`no paper "${ref}" in ${store}`);
  const events = await papers.events(paper.id);
  const meta = { exportedAt: new Date().toISOString(), store, paperId: paper.id, alias: paper.alias ?? null };
  const paperFile = flag("paper");
  const eventsFile = flag("events");
  if (paperFile) writeFileSync(paperFile, JSON.stringify({ ...meta, paper: publicPaper(paper, Date.now(), { links: paper.publicLinks === true }) }, null, 2));
  if (eventsFile) {
    writeFileSync(
      eventsFile,
      JSON.stringify(
        {
          ...meta,
          note: "Ordered event stream as the board emitted it. `private` is joined from the stored paper (answer keys, quotes, blind answers) and is never sent to clients before marking.",
          events: enrich(paper, events),
        },
        null,
        2,
      ),
    );
  }
  console.log(`${paper.title}: ${events.length} events, ${paper.questionIds.length} questions -> ${[paperFile, eventsFile].filter(Boolean).join(", ")}`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
