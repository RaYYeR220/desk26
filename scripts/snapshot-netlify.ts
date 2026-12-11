// Writes the landing page's first-paint copy of Netlify's 2026 paper: the paper exactly as its
// public API returns it, plus one real Netlify post per month of 2026 for the twelve cards.
// The page shows this until the live API answers, and keeps showing it if the API can't.
//
//   node scripts/snapshot-netlify.ts <baseUrl> <netlify-2026.json> [out.json]
//
// <netlify-2026.json> is the list of Netlify's 2026 blog posts and changelog entries the
// paper's sources were picked from (kind, date, title, url, summary, authors | tags).

import { readFile, writeFile } from "node:fs/promises";

interface YearItem {
  kind: "blog" | "changelog";
  date: string;
  title: string;
  url: string;
  summary?: string;
  authors?: string | string[];
  tags?: string[];
}

interface PaperSourceView {
  id: string;
  title: string;
  author?: string;
  url?: string;
}

// Months with nothing on the paper show one notable piece from that month instead.
const PICKS: Record<number, string> = {
  1: "https://www.netlify.com/blog/10-million-developers/",
  2: "https://www.netlify.com/changelog/2026-02-27-agent-runners-linear-integration/",
  5: "https://www.netlify.com/blog/how-we-built-netlify-database-for-ai-native-development/",
  6: "https://www.netlify.com/blog/how-we-measure-netlify-agent-experience/",
  7: "https://www.netlify.com/blog/thirteen-years-of-netlify-drop/",
  9: "https://www.netlify.com/blog/edge-functions-firecracker-microvms/",
};

const [base, listPath, out = "src/data/netlify-2026.json"] = process.argv.slice(2);
if (!base || !listPath) {
  console.error("usage: node scripts/snapshot-netlify.ts <baseUrl> <netlify-2026.json> [out.json]");
  process.exit(1);
}

const norm = (u = "") => u.replace(/\/+$/, "").toLowerCase();
const list = JSON.parse(await readFile(listPath, "utf8"));
const items: YearItem[] = (list.items ?? list).filter((i: YearItem) => i.date?.startsWith("2026-"));
const byUrl = new Map(items.map((i) => [norm(i.url), i]));
const authorOf = (i?: YearItem) => (Array.isArray(i?.authors) ? i.authors.join(", ") : i?.authors) || undefined;

const res = await fetch(new URL("/api/papers/netlify-2026", base));
if (!res.ok) throw new Error(`GET /api/papers/netlify-2026 -> ${res.status}`);
const paper = await res.json();
if (paper.status !== "ready" || !Array.isArray(paper.drafts)) throw new Error("the paper isn't ready, or this deploy doesn't list drafts yet");

const sources: Record<string, { date: string; kind: "blog" | "changelog" }> = {};
for (const s of paper.sources as PaperSourceView[]) {
  const item = byUrl.get(norm(s.url));
  if (!item) throw new Error(`source ${s.id} (${s.url}) isn't in the list of Netlify's 2026 pieces`);
  sources[s.id] = { date: item.date, kind: item.kind };
}

const onPaper = (sourceId: string) => paper.drafts.filter((d: { sourceId: string; onPaper: boolean }) => d.sourceId === sourceId && d.onPaper).length;

const months = Array.from({ length: 12 }, (_, i) => {
  const m = i + 1;
  const mm = String(m).padStart(2, "0");
  const inMonth = items.filter((x) => x.date.slice(5, 7) === mm);
  const fromPaper = (paper.sources as PaperSourceView[])
    .filter((s) => sources[s.id].date.slice(5, 7) === mm)
    .sort((a, b) => onPaper(b.id) - onPaper(a.id) || sources[a.id].date.localeCompare(sources[b.id].date));
  const lead = fromPaper[0];
  const item = lead ? byUrl.get(norm(lead.url))! : byUrl.get(norm(PICKS[m]));
  if (!item) throw new Error(`no piece picked for month ${m}`);
  return {
    month: m,
    date: item.date,
    kind: item.kind,
    title: item.title,
    url: item.url,
    author: authorOf(item),
    tags: item.kind === "changelog" ? (item.tags ?? []).slice(0, 2) : undefined,
    summary: item.summary ?? "",
    count: inMonth.length,
    sourceId: lead?.id,
    also: fromPaper.slice(1).map((s) => s.id),
  };
});

const snapshot = {
  paper,
  sources,
  year: { total: items.length, blog: items.filter((i) => i.kind === "blog").length, changelog: items.filter((i) => i.kind === "changelog").length },
  months,
};
await writeFile(out, JSON.stringify(snapshot, null, 2) + "\n");
console.log(`wrote ${out}: ${paper.sources.length} sources, ${paper.drafts.length} drafts, ${months.filter((m) => m.sourceId).length} months on the paper`);
