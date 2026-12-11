// Copies a paper the real board set on a draft (record, event log, public name) into another
// store, so production gets the same paper without paying for it twice. Sittings, class rows
// and the spend ledger stay where they were. Dry run unless --apply.
//
//   node scripts/copy-paper.ts <paperId|alias> [--from desk26-draft] [--to desk26] [--apply] [--force]

import type { KV } from "../server/kv.ts";
import { PaperStore } from "../server/papers.ts";
import type { Paper, PaperEvent } from "../server/types.ts";
import { openStore } from "./blobs.ts";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const ref = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--"));
const from = flag("from") ?? "desk26-draft";
const to = flag("to") ?? "desk26";
const apply = args.includes("--apply");
const force = args.includes("--force");

export interface CopyPlan {
  paper: Paper;
  events: PaperEvent[];
  writes: { key: string; exists: boolean }[];
}

/** Works out what copying `ref` from `src` to `dst` would write, and what's already there. */
export async function planCopy(src: KV, dst: KV, ref: string): Promise<CopyPlan> {
  const paper = await new PaperStore(src).get(ref);
  if (!paper) throw new Error(`no paper "${ref}" in the source store`);
  if (paper.status !== "ready") throw new Error(`paper ${paper.id} is ${paper.status}, not ready`);
  const events = await new PaperStore(src).events(paper.id);
  const keys = [`papers/${paper.id}`, `eventlog/${paper.id}`, ...(paper.alias ? [`alias/${paper.alias}`] : [])];
  const writes = await Promise.all(keys.map(async (key) => ({ key, exists: (await dst.get(key)) !== null })));
  return { paper, events, writes };
}

export async function applyCopy(dst: KV, plan: CopyPlan, force: boolean): Promise<void> {
  const clash = plan.writes.filter((w) => w.exists && !w.key.startsWith("alias/"));
  if (clash.length && !force) throw new Error(`already in the destination: ${clash.map((w) => w.key).join(", ")} (use --force to overwrite)`);
  const store = new PaperStore(dst);
  await store.put(plan.paper);
  await store.seal(plan.paper.id, plan.events);
  if (plan.paper.alias) await store.setAlias(plan.paper.alias, plan.paper.id);
}

async function main() {
  if (!ref) {
    console.error("usage: node scripts/copy-paper.ts <paperId|alias> [--from desk26-draft] [--to desk26] [--apply] [--force]");
    process.exit(2);
  }
  const [src, dst] = await Promise.all([openStore(from), openStore(to)]);
  const plan = await planCopy(src, dst, ref);
  const { paper } = plan;
  console.log(`"${paper.title}" ${paper.id}${paper.alias ? ` (alias ${paper.alias})` : ""}: ${paper.questionIds.length} questions, ${plan.events.length} events, set for ${paper.stats.credits} credits`);
  console.log(`${apply ? "writing" : "would write"} ${from} -> ${to}:`);
  for (const w of plan.writes) console.log(`  ${w.key}${w.exists ? "  (exists in destination)" : ""}`);
  if (!apply) {
    console.log("dry run: nothing written. Add --apply to copy.");
    return;
  }
  await applyCopy(dst, plan, force);
  console.log("copied.");
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
