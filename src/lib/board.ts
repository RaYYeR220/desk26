// What the board has done so far with one paper: built up from its event stream while the
// paper is being set (and replayed after a reload), or straight from the finished paper.

import type { QuestionKind } from "../../server/types.ts";
import type { PaperEvent, PaperSourceView, PaperStats, PublicDraft, PublicPaper } from "../api.ts";

export type RowState = "drafted" | PublicDraft["state"];

export interface BoardRow {
  id: string;
  kind: QuestionKind;
  question: string;
  state: RowState;
  probability: number | null;
  blindAnswer?: string;
  quote?: string;
  reason?: string;
  onPaper?: boolean;
  /** Position on the paper, once the paper is ready. */
  n?: number;
  memory?: boolean;
  /** Rewritten from a two-part draft. */
  repaired?: boolean;
}

export interface BoardSource {
  id: string;
  title: string;
  author?: string;
  site?: string;
  url?: string;
  origin: PaperSourceView["origin"];
  basis: PaperSourceView["basis"];
  chars: number;
  status: "pending" | "read" | "unreadable" | "failed";
  reason?: string;
  rows: BoardRow[];
}

export interface BoardCounts {
  read: number;
  drafted: number;
  dropped: number;
  struck: number;
  kept: number;
}

export interface Board {
  status: "setting" | "ready" | "failed";
  failure?: string;
  estimate: number;
  sources: BoardSource[];
  counts: BoardCounts;
  stats?: PaperStats;
  /** The source the latest event was about: the card the eye should be on. */
  focus?: string;
  lastSeq: number;
}

const DROPPED: RowState[] = ["rejectedShape", "quoteMissing", "dropped"];
export const isDropped = (s: RowState) => DROPPED.includes(s);

export function emptyBoard(paper: Pick<PublicPaper, "sources" | "estimateCredits">): Board {
  return {
    status: "setting",
    estimate: paper.estimateCredits,
    sources: paper.sources.map((s) => ({
      id: s.id,
      title: s.title,
      author: s.author,
      site: s.site,
      url: s.url,
      origin: s.origin,
      basis: s.basis,
      chars: s.chars,
      status: "pending",
      rows: [],
    })),
    counts: { read: 0, drafted: 0, dropped: 0, struck: 0, kept: 0 },
    lastSeq: 0,
  };
}

function count(sources: BoardSource[]): BoardCounts {
  const rows = sources.flatMap((s) => s.rows);
  return {
    read: sources.filter((s) => s.status !== "pending").length,
    drafted: rows.length,
    dropped: rows.filter((r) => isDropped(r.state)).length,
    struck: rows.filter((r) => r.state === "struckBlind").length,
    kept: rows.filter((r) => r.state === "accepted").length,
  };
}

function withSource(b: Board, id: string, fn: (s: BoardSource) => BoardSource): BoardSource[] {
  return b.sources.map((s) => (s.id === id ? fn(s) : s));
}

function withRow(b: Board, sourceId: string, rowId: string, patch: Partial<BoardRow>): BoardSource[] {
  return withSource(b, sourceId, (s) => ({ ...s, rows: s.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) }));
}

/** Applies one event. Events already applied (a replay after reconnecting) change nothing. */
export function applyEvent(b: Board, e: PaperEvent): Board {
  if (e.seq <= b.lastSeq) return b;
  let sources = b.sources;
  let focus = b.focus;
  let next: Partial<Board> = {};
  switch (e.type) {
    case "paper.started":
      next = { estimate: e.estimateCredits };
      break;
    case "source.read":
      sources = withSource(b, e.sourceId, (s) => ({ ...s, status: "read", title: e.title, chars: e.chars }));
      focus = e.sourceId;
      break;
    case "source.unreadable":
      sources = withSource(b, e.sourceId, (s) => ({ ...s, status: "unreadable", reason: e.reason, title: e.title || s.title }));
      focus = e.sourceId;
      break;
    case "source.failed":
      sources = withSource(b, e.sourceId, (s) => ({ ...s, status: "failed", reason: e.reason }));
      focus = e.sourceId;
      break;
    case "question.drafted":
      sources = withSource(b, e.sourceId, (s) =>
        s.rows.some((r) => r.id === e.questionId) ? s : { ...s, rows: [...s.rows, { id: e.questionId, kind: e.kind, question: e.question, state: "drafted", probability: null }] },
      );
      focus = e.sourceId;
      break;
    case "question.rejectedShape":
      sources = withRow(b, e.sourceId, e.questionId, { state: "rejectedShape", reason: e.reason });
      focus = e.sourceId;
      break;
    case "question.quoteMissing":
      sources = withRow(b, e.sourceId, e.questionId, { state: "quoteMissing" });
      focus = e.sourceId;
      break;
    case "question.repaired":
      sources = withRow(b, e.sourceId, e.questionId, { question: e.question, repaired: true });
      focus = e.sourceId;
      break;
    case "question.held":
      sources = withRow(b, e.sourceId, e.questionId, { state: "held" });
      focus = e.sourceId;
      break;
    case "question.dropped":
      sources = withRow(b, e.sourceId, e.questionId, { state: "dropped", reason: e.reason });
      focus = e.sourceId;
      break;
    case "question.struckBlind":
      sources = withRow(b, e.sourceId, e.questionId, { state: "struckBlind", probability: e.probability, blindAnswer: e.blindAnswer });
      focus = e.sourceId;
      break;
    case "question.accepted":
      sources = withRow(b, e.sourceId, e.questionId, { state: "accepted", probability: e.probability, memory: e.check === "memory" });
      focus = e.sourceId;
      break;
    case "paper.ready": {
      const n = new Map(e.questions.map((q) => [q.id, q.n]));
      sources = b.sources.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, onPaper: n.has(r.id), n: n.get(r.id) })) }));
      next = { status: "ready", stats: e.stats };
      break;
    }
    case "paper.failed":
      next = { status: "failed", failure: e.reason, stats: e.stats };
      break;
  }
  return { ...b, ...next, sources, focus, counts: count(sources), lastSeq: e.seq };
}

/** The finished board, straight from a set paper (no events needed). */
export function boardFromPaper(paper: PublicPaper): Board {
  const n = new Map(paper.questions.map((q) => [q.id, q.n]));
  const memory = new Set(paper.questions.filter((q) => q.check === "memory").map((q) => q.id));
  const base = emptyBoard(paper);
  const sources: BoardSource[] = base.sources.map((s) => {
    const src = paper.sources.find((x) => x.id === s.id)!;
    return {
      ...s,
      status: src.status === "pending" ? "pending" : src.status,
      reason: src.reason,
      rows: paper.drafts
        .filter((d) => d.sourceId === s.id)
        .map((d) => ({
          id: d.id,
          kind: d.kind,
          question: d.question,
          state: d.state,
          probability: d.probability,
          blindAnswer: d.blindAnswer,
          quote: d.quote,
          reason: d.reason,
          onPaper: d.onPaper,
          n: n.get(d.id),
          memory: memory.has(d.id),
          repaired: d.repaired,
        })),
    };
  });
  return {
    status: paper.status,
    failure: paper.failure,
    estimate: paper.estimateCredits,
    sources,
    counts: count(sources),
    stats: paper.stats,
    lastSeq: Number.POSITIVE_INFINITY,
  };
}

/** Why a draft never reached the blind test, in the board's own words. */
export function droppedReason(r: Pick<BoardRow, "state" | "reason">): string {
  if (r.state === "quoteMissing") return "quoted a line the piece doesn't contain";
  if (r.state === "rejectedShape") return /two|and/.test(r.reason ?? "") ? `asked two things at once${/rewrite/.test(r.reason ?? "") ? ", even rewritten" : ""}` : (r.reason ?? "wasn't a single question");
  return r.reason ?? "couldn't be checked";
}

/** How long the live view lingers on each event, so the board can be watched rather than skimmed. */
export function paceFor(e: PaperEvent, backlog: number): number {
  const base: Record<PaperEvent["type"], number> = {
    "paper.started": 300,
    "source.read": 420,
    "source.unreadable": 700,
    "source.failed": 700,
    "question.drafted": 260,
    "question.rejectedShape": 520,
    "question.repaired": 900,
    "question.held": 300,
    "question.quoteMissing": 520,
    "question.dropped": 520,
    "question.accepted": 760,
    "question.struckBlind": 1500,
    "paper.ready": 200,
    "paper.failed": 200,
  };
  const ms = base[e.type];
  if (backlog > 24) return ms / 5;
  if (backlog > 10) return ms / 2.5;
  return ms;
}
