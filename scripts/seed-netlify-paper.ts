// Sets "Netlify's 2026" paper with the real board on a deployed Desk 26 and publishes it
// under a stable name, so anyone can sit it without setting anything.
//
//   SEED_TOKEN=... node scripts/seed-netlify-paper.ts <baseUrl> --file <netlify-2026.json> [--urls a,b,c] [--count 8] [--alias netlify-2026] [--dry]
//
// The JSON lists Netlify's 2026 blog posts and changelog entries ({ items: [{ kind, date,
// title, url, body_chars? }] }). `--urls` picks sources from it by hand; otherwise the
// script spreads them across the year. The paper itself is never written by hand: the
// deployed pipeline reads the posts, drafts, checks and strikes like any other paper.
// These are public posts, so the paper shows their full links to everyone.

import { readFileSync } from "node:fs";
import { client, describeEvent } from "./client.ts";

interface Item {
  kind: "blog" | "changelog";
  date: string;
  title: string;
  url: string;
  body_chars?: number;
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const base = args.find((a) => /^https?:\/\//.test(a));
const file = flag("file");
const count = Number(flag("count") ?? 8);
const urls = flag("urls")?.split(",").map((u) => u.trim()).filter(Boolean);
const alias = flag("alias") ?? "netlify-2026";
const dry = args.includes("--dry");

/**
 * Spreads the paper across the year: one source per month, round-robin, preferring blog
 * posts (full articles) and then the longest changelog entries.
 */
export function pickItems(items: Item[], n: number): Item[] {
  const byMonth = new Map<string, Item[]>();
  for (const it of items.filter((i) => i.date.startsWith("2026") && /^https:\/\/www\.netlify\.com\//.test(i.url))) {
    const m = it.date.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), it]);
  }
  for (const list of byMonth.values()) {
    list.sort((a, b) => (a.kind === b.kind ? (b.body_chars ?? 0) - (a.body_chars ?? 0) || a.url.localeCompare(b.url) : a.kind === "blog" ? -1 : 1));
  }
  const all = [...byMonth.keys()].sort();
  // With fewer sources than months, visit evenly spaced months first so the paper covers the whole year.
  const spread = [...new Set(Array.from({ length: Math.min(n, all.length) }, (_, i) => all[Math.floor((i * all.length) / Math.min(n, all.length))]))];
  const months = [...spread, ...all.filter((m) => !spread.includes(m))];
  const picked: Item[] = [];
  for (let round = 0; picked.length < n; round++) {
    let added = false;
    for (const m of months) {
      const it = byMonth.get(m)![round];
      if (it && picked.length < n) {
        picked.push(it);
        added = true;
      }
    }
    if (!added) break;
  }
  return picked.sort((a, b) => a.date.localeCompare(b.date));
}

async function main() {
  if (!base || !file) {
    console.error("usage: node scripts/seed-netlify-paper.ts <baseUrl> --file <netlify-2026.json> [--count 10] [--alias netlify-2026] [--dry]");
    process.exit(2);
  }
  const items = (JSON.parse(readFileSync(file, "utf8")) as { items: Item[] }).items;
  const picked = urls
    ? urls.map((u) => items.find((i) => i.url === u) ?? (() => { throw new Error(`not in the list: ${u}`); })())
    : pickItems(items, Math.min(8, count));
  console.log(`picked ${picked.length} of ${items.length}:`);
  for (const p of picked) console.log(`  ${p.date} ${p.kind.padEnd(9)} ${p.url}`);
  if (dry) return;

  const token = process.env.SEED_TOKEN;
  if (!token) throw new Error("SEED_TOKEN is not set");
  const { call, follow } = client(base, { "x-desk26-seed": token });

  const preview = await call("POST", "/sources/preview", { origin: "links", content: picked.map((p) => p.url).join("\n") });
  const { paperId, estimateCredits } = await call("POST", "/papers", { title: "Netlify's 2026", sources: preview.sources, publicLinks: true });
  console.log(`paper ${paperId}, estimate ${estimateCredits} credits`);
  const last = await follow(paperId, (e) => console.log(`  ${String(e.seq).padStart(3)} ${describeEvent(e)}`));
  if (last.type !== "paper.ready") {
    console.error("the board couldn't set the paper; nothing published");
    process.exit(1);
  }
  const published = await call("POST", `/papers/${paperId}/alias`, { alias });
  console.log(`published as ${alias}: ${published.questions.length} questions`);
  console.log(`${base.replace(/\/$/, "")}/p/${alias}`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/").replace(/^(?=[A-Za-z]:)/, "/")}`) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
