import type { Board } from "./board.ts";
import type { Usage } from "./budget.ts";
import type { Candidate, ClassStats, Mark, Paper, Sitting, Transcript, TranscriptItem, Verdict } from "./types.ts";
import { shareTitle, siteOf } from "./share.ts";
import { fnv1a, withTimeout } from "./util.ts";

const SCORE: Record<Verdict | "unanswered", number> = { kept: 1, partly: 0.5, faded: 0, unanswered: 0 };

/** How sure the marker must be before an answer counts as kept. */
const KEPT_AT = 0.6;

/**
 * The marker's top choice wins near-ties too easily ("a few thousand" for "more than
 * 10,000" came back kept at 0.49 against 0.35). An answer only counts as kept when the
 * marker is sure of it; otherwise it's partly if kept and partly together are likelier
 * than faded, and faded if not.
 */
export function calibratedVerdict(p: Partial<Record<Verdict, number>>, choice: Verdict): Verdict {
  if (p.kept === undefined && p.partly === undefined && p.faded === undefined) return choice;
  const kept = p.kept ?? 0;
  if (kept >= KEPT_AT) return "kept";
  return kept + (p.partly ?? 0) >= 0.5 ? "partly" : "faded";
}
const pct = (x: number) => Math.round(x * 100);

/** Marks one answer. "Don't remember" and blank answers are faded without spending a call. */
export async function markAnswer(
  board: Board,
  c: Candidate,
  answer: string | null,
  opts: { now: () => number; timeoutMs: number },
): Promise<{ mark: Mark; usage?: Usage }> {
  const text = answer?.trim() ?? "";
  if (!text) {
    return { mark: { questionId: c.id, verdict: "faded", probabilities: {}, confidence: null, answer: null, dontRemember: answer === null, at: opts.now() } };
  }
  const r = await withTimeout("marking", opts.timeoutMs, (signal) =>
    board.mark({ question: c.question, answerKey: c.answerKey, quote: c.check === "memory" ? null : c.quote, answer: text }, signal),
  );
  return {
    mark: {
      questionId: c.id,
      // A marker that answers checks has already turned them into a verdict (verdict.ts).
      verdict: r.checks ? r.verdict : calibratedVerdict(r.probabilities, r.verdict),
      choice: r.choice ?? r.verdict,
      probabilities: r.probabilities,
      confidence: r.confidence,
      ...(r.checks ? { checks: r.checks } : {}),
      answer: text,
      dontRemember: false,
      at: opts.now(),
    },
    usage: r.usage,
  };
}

export function transcriptFrom(paper: Paper, sitting: Sitting, marks: Mark[], opts: { id: string; finishedAt: number; shareAnswers: boolean }): Transcript {
  const byQ = new Map(marks.map((m) => [m.questionId, m]));
  const items: TranscriptItem[] = paper.questionIds.map((qid, i) => {
    const c = paper.candidates.find((x) => x.id === qid)!;
    const s = paper.sources.find((x) => x.id === c.sourceId)!;
    const m = byQ.get(qid);
    const item: TranscriptItem = {
      questionId: qid,
      n: i + 1,
      question: c.question,
      kind: c.kind,
      sourceId: s.id,
      sourceTitle: shareTitle(s),
      site: siteOf(s.url),
      url: paper.publicLinks ? s.url : undefined,
      check: c.check,
      verdict: m?.verdict ?? "unanswered",
      probabilities: m?.probabilities ?? {},
      quote: c.check === "memory" || !c.quote ? null : c.quote,
      answerKey: c.answerKey,
    };
    if (opts.shareAnswers) item.answer = m?.answer ?? null;
    return item;
  });

  const counts = { kept: 0, partly: 0, faded: 0, unanswered: 0 };
  for (const it of items) counts[it.verdict]++;
  const total = items.reduce((sum, it) => sum + SCORE[it.verdict], 0);

  const perSource: Transcript["perSource"] = [];
  for (const s of paper.sources) {
    const mine = items.filter((it) => it.sourceId === s.id);
    if (!mine.length) continue;
    const score = mine.reduce((sum, it) => sum + SCORE[it.verdict], 0);
    perSource.push({ sourceId: s.id, title: shareTitle(s), site: siteOf(s.url), url: paper.publicLinks ? s.url : undefined, score, of: mine.length, pct: pct(score / mine.length) });
  }

  return {
    id: opts.id,
    paperId: paper.id,
    paperTitle: paper.title,
    name: sitting.name,
    startedAt: sitting.startedAt,
    finishedAt: opts.finishedAt,
    seconds: Math.max(0, Math.round((opts.finishedAt - sitting.startedAt) / 1000)),
    keptPct: items.length ? pct(total / items.length) : 0,
    counts,
    perSource,
    stuck: items.filter((it) => it.verdict === "kept"),
    faded: items.filter((it) => it.verdict !== "kept"),
    items,
    sharedAnswers: opts.shareAnswers,
  };
}

/** One finished sitting as the class sees it: no names, no answers. */
export interface ClassRow {
  sittingId: string;
  keptPct: number;
  verdicts: Record<string, Verdict | "unanswered">;
  at: number;
}

export function classRow(t: Transcript, sittingId: string): ClassRow {
  return { sittingId, keptPct: t.keptPct, verdicts: Object.fromEntries(t.items.map((it) => [it.questionId, it.verdict])), at: t.finishedAt };
}

export function classStats(paper: Paper, rows: ClassRow[]): ClassStats {
  const perQuestion = paper.questionIds.map((qid, i) => {
    const c = paper.candidates.find((x) => x.id === qid)!;
    const vs = rows.map((r) => r.verdicts[qid] ?? "unanswered");
    return {
      questionId: qid,
      n: i + 1,
      question: c.question,
      answered: vs.filter((v) => v !== "unanswered").length,
      keptRate: rows.length ? vs.reduce((sum, v) => sum + SCORE[v], 0) / rows.length : null,
    };
  });
  const rated = perQuestion.filter((q) => q.keptRate !== null);
  const hardest = rated.length ? rated.reduce((a, b) => (b.keptRate! < a.keptRate! ? b : a)).questionId : null;
  return {
    paperId: paper.id,
    sittings: rows.length,
    averageKeptPct: rows.length ? Math.round(rows.reduce((s, r) => s + r.keptPct, 0) / rows.length) : null,
    perQuestion,
    hardest,
  };
}

/** The morning resit: one faded question a day, the same one all day. */
export function resitPick(t: Transcript, day: string): TranscriptItem | null {
  if (!t.faded.length) return null;
  return t.faded[fnv1a(`${t.id}:${day}`) % t.faded.length];
}
