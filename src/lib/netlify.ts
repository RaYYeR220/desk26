// Netlify's 2026 paper: the judges' exam. The page paints from a build-time copy of its public
// API response (src/data/netlify-2026.json, written by scripts/snapshot-netlify.ts) and swaps in
// the live paper when it answers.

import type { QuestionKind } from "../../server/types.ts";
import type { PublicPaper } from "../api.ts";
import raw from "../data/netlify-2026.json";
import { droppedReason } from "./board.ts";
import { monthName, spineTitle } from "./format.ts";

export const NETLIFY = "netlify-2026";

export interface MonthPick {
  month: number;
  date: string;
  kind: "blog" | "changelog";
  title: string;
  url: string;
  author?: string;
  tags?: string[];
  summary: string;
  count: number;
  sourceId?: string;
  also: string[];
}

export interface Snapshot {
  paper: PublicPaper;
  sources: Record<string, { date: string; kind: "blog" | "changelog" }>;
  year: { total: number; blog: number; changelog: number };
  months: MonthPick[];
}

export const snapshot = raw as unknown as Snapshot;

export const isNetlify = (p: Pick<PublicPaper, "id" | "alias"> | null | undefined) => !!p && (p.alias === NETLIFY || p.id === snapshot.paper.id);

/** Publication date and kind of one of the paper's sources. */
export const sourceMeta = (sourceId: string) => snapshot.sources[sourceId];

/** A question as the twelve cards show it. Questions on the paper carry no blind answer and no line. */
export interface HeroRow {
  id: string;
  kind: QuestionKind;
  question: string;
  state: "accepted" | "struckBlind";
  probability: number | null;
  n?: number;
  blindAnswer?: string;
  quote?: string;
}

export interface MonthCard extends MonthPick {
  index: number;
  mon: string;
  day: string;
  spine: string;
  source?: { id: string; title: string; chars: number; author?: string };
  rows: HeroRow[];
  dropped: { id: string; why: string }[];
  alsoTitles: string[];
}

export function monthCards(paper: PublicPaper, picks: MonthPick[] = snapshot.months): MonthCard[] {
  const n = new Map(paper.questions.map((q) => [q.id, q.n]));
  return picks.map((m, index) => {
    const src = m.sourceId ? paper.sources.find((s) => s.id === m.sourceId) : undefined;
    const drafts = src ? paper.drafts.filter((d) => d.sourceId === src.id) : [];
    const rows: HeroRow[] = drafts
      .filter((d) => d.state === "accepted" || d.state === "struckBlind")
      .map((d) =>
        d.state === "accepted"
          ? { id: d.id, kind: d.kind, question: d.question, state: "accepted", probability: d.probability, n: n.get(d.id) }
          : { id: d.id, kind: d.kind, question: d.question, state: "struckBlind", probability: d.probability, blindAnswer: d.blindAnswer, quote: d.quote },
      );
    return {
      ...m,
      index,
      mon: monthName(m.month),
      day: m.date.slice(8, 10),
      spine: spineTitle(m.title),
      source: src ? { id: src.id, title: src.title, chars: src.chars, author: src.author } : undefined,
      rows,
      dropped: drafts.filter((d) => !rows.some((r) => r.id === d.id)).map((d) => ({ id: d.id, why: droppedReason(d) })),
      alsoTitles: m.also.map((id) => paper.sources.find((s) => s.id === id)?.title ?? "").filter(Boolean),
    };
  });
}

/**
 * Sources the board kept nothing from, and why: a sentence the page may print only because
 * the paper itself says so.
 */
export function nothingKept(paper: PublicPaper): { titles: string[]; struck: number; dropped: string[] } | null {
  const empty = paper.sources.filter((s) => {
    const d = paper.drafts.filter((x) => x.sourceId === s.id);
    return s.status === "read" && d.length > 0 && d.every((x) => x.state !== "accepted");
  });
  if (!empty.length) return null;
  const drafts = paper.drafts.filter((d) => empty.some((s) => s.id === d.sourceId));
  return {
    titles: empty.map((s) => s.title),
    struck: drafts.filter((d) => d.state === "struckBlind").length,
    dropped: drafts.filter((d) => d.state !== "struckBlind").map((d) => droppedReason(d)),
  };
}

/** The struck question worth showing first: the surest strike, then the shortest blind answer. */
export function showcaseStrike(paper: PublicPaper) {
  return paper.drafts
    .filter((d) => d.state === "struckBlind" && d.blindAnswer && d.quote)
    .sort((a, b) => (b.probability ?? 0) - (a.probability ?? 0) || (a.blindAnswer?.length ?? 0) - (b.blindAnswer?.length ?? 0))[0];
}
