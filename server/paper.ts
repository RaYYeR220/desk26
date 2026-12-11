import type { Board } from "./board.ts";
import { creditsFor, type Budget, type Usage } from "./budget.ts";
import { draftsFor, MIN_QUESTIONS, rewritesFor } from "./estimate.ts";
import type { ReadResult } from "./extract.ts";
import type { EventBus, PaperStore } from "./papers.ts";
import { quoteFound } from "./quote.ts";
import { questionShape } from "./shape.ts";
import { shareTitle, siteOf } from "./share.ts";
import { MAX_QUESTIONS, selectQuestions } from "./select.ts";
import { MEMORY_NOTE } from "./sources/index.ts";
import { windowFor, windowText } from "./sources/window.ts";
import type { Basis, Candidate, Draft, Origin, Paper, PaperEvent, PaperEventBody, PaperSource, PaperStats, PublicDraft, PublicQuestion } from "./types.ts";
import { errorText, mapLimit, shortHash, TimeoutError, withTimeout } from "./util.ts";

export interface SourceInput {
  origin: Origin;
  basis: Basis;
  title: string;
  author?: string;
  url?: string;
  text?: string;
  chars?: number;
}

export interface SetterDeps {
  board: Board;
  budget: Budget;
  papers: PaperStore;
  bus: EventBus;
  read: (url: string) => Promise<ReadResult>;
  now?: () => number;
  timeouts?: Partial<Timeouts>;
  concurrency?: number;
  minQuestions?: number;
}

interface Timeouts {
  read: number;
  draft: number;
  blind: number;
  judge: number;
  rewrite: number;
}

const TIMEOUTS: Timeouts = { read: 10_000, draft: 45_000, blind: 25_000, judge: 20_000, rewrite: 20_000 };
export { MIN_QUESTIONS };
/** At most this many drafts per source go to the blind test at first; the rest are held in reserve. */
const TESTED_PER_SOURCE = 2;

/** What a timed-out call is assumed to have cost: we can't know if it was billed, so we assume it was. */
const TIMEOUT_USAGE: Record<string, Usage> = {
  draft: { model: "claude-haiku-5-5", inTok: 2500, outTok: 700 },
  blind: { model: "gpt-6-luna", inTok: 150, outTok: 400 },
  judge: { model: "gpt-6-luna", inTok: 260, outTok: 0 },
  rewrite: { model: "claude-haiku-5-5", inTok: 300, outTok: 150 },
};

const emptyStats = (sources: number): PaperStats => ({
  sources,
  read: 0,
  unreadable: 0,
  drafted: 0,
  rejectedShape: 0,
  quoteMissing: 0,
  struckBlind: 0,
  accepted: 0,
  dropped: 0,
  selected: 0,
  credits: 0,
  repaired: 0,
  held: 0,
});

export function newPaper(input: { id: string; title: string; sources: SourceInput[] }, now: number): Paper {
  const size = windowFor(input.sources.length);
  const sources: PaperSource[] = input.sources.map((s, i) => {
    const full = s.basis === "text" ? (s.text ?? "").trim() : "";
    return {
      id: `s${i + 1}`,
      origin: s.origin,
      basis: s.basis,
      title: s.title.trim().slice(0, 200) || "Untitled",
      author: s.author?.trim().slice(0, 120) || undefined,
      url: s.basis === "url" ? s.url : undefined,
      text: s.basis === "text" ? windowText(full, shortHash(`${s.title}\u0000${full.length}`), size) : undefined,
      chars: s.basis === "text" ? Math.max(full.length, s.chars ?? 0) : 0,
      status: "pending",
    };
  });
  return {
    id: input.id,
    title: input.title.trim().slice(0, 120) || "My 2026 reading",
    createdAt: now,
    status: "setting",
    sources,
    candidates: [],
    questionIds: [],
    stats: emptyStats(sources.length),
    estimateCredits: 0,
  };
}

export function publicQuestions(paper: Paper): PublicQuestion[] {
  return paper.questionIds.map((id, i) => {
    const c = paper.candidates.find((x) => x.id === id)!;
    const s = paper.sources.find((x) => x.id === c.sourceId);
    return { id: c.id, n: i + 1, sourceId: c.sourceId, sourceTitle: s ? shareTitle(s) : "", kind: c.kind, question: c.question, check: c.check };
  });
}

/**
 * Every drafted question and what became of it, for the paper's page and the board's
 * replay. `quote` appears only on struck questions and only when the viewer may see the
 * source itself; questions on the paper never carry a blind answer or a line.
 */
export function publicDrafts(paper: Paper, opts: { links: boolean }): PublicDraft[] {
  const checked = (c: Candidate) => c.state === "accepted" || c.state === "struckBlind";
  return paper.candidates
    .filter((c): c is Candidate & { state: PublicDraft["state"] } => c.state !== "drafted")
    .map((c) => {
      const d: PublicDraft = {
        id: c.id,
        sourceId: c.sourceId,
        kind: c.kind,
        question: c.question,
        state: c.state,
        onPaper: paper.questionIds.includes(c.id),
        probability: checked(c) ? (c.blindProbability ?? null) : null,
      };
      if (c.state === "struckBlind") {
        if (c.blindAnswer) d.blindAnswer = c.blindAnswer;
        if (opts.links && c.quote) d.quote = c.quote;
      }
      if (c.reason && (c.state === "rejectedShape" || c.state === "dropped")) d.reason = c.reason;
      if (c.repairedFrom) d.repaired = true;
      return d;
    });
}

const STALL_MS = 15 * 60_000;

/**
 * The paper as anyone with its link sees it: no keys, no quotes, no source text, and links
 * reduced to their site unless the viewer owns the paper (or its sources are public pages).
 */
export function publicPaper(paper: Paper, now: number, opts: { links?: boolean } = {}) {
  const links = opts.links === true || paper.publicLinks === true;
  const stalled = paper.status === "setting" && now - paper.createdAt > STALL_MS;
  const memory = paper.candidates.some((c) => c.check === "memory" && paper.questionIds.includes(c.id));
  return {
    id: paper.id,
    alias: paper.alias,
    title: paper.title,
    status: stalled ? ("failed" as const) : paper.status,
    failure: stalled ? "The board stopped before finishing this paper." : paper.failure,
    createdAt: paper.createdAt,
    finishedAt: paper.finishedAt,
    sources: paper.sources.map((s) => ({
      id: s.id,
      origin: s.origin,
      basis: s.basis,
      title: links ? s.title : shareTitle(s),
      author: s.author,
      site: siteOf(s.url),
      url: links ? s.url : undefined,
      chars: s.chars,
      status: s.status,
      reason: s.reason,
    })),
    questions: paper.status === "ready" ? publicQuestions(paper) : [],
    drafts: paper.status === "setting" ? [] : publicDrafts(paper, { links }),
    stats: paper.stats,
    estimateCredits: paper.estimateCredits,
    memoryNote: memory ? MEMORY_NOTE : undefined,
    linksShown: links,
  };
}

/** Hands out sequence numbers, persists each event and tells live listeners. */
export class EventLog {
  readonly events: PaperEvent[] = [];
  private seq: number;
  private paperId: string;
  private papers: PaperStore;
  private bus: EventBus;
  private now: () => number;

  constructor(paperId: string, papers: PaperStore, bus: EventBus, now: () => number, startSeq = 0) {
    this.paperId = paperId;
    this.papers = papers;
    this.bus = bus;
    this.now = now;
    this.seq = startSeq;
  }

  private chain: Promise<void> = Promise.resolve();

  /**
   * Live listeners hear events in sequence order straight away; writes are chained so the
   * stored log never has a gap a reconnecting stream could fall into.
   */
  async emit(body: PaperEventBody): Promise<PaperEvent> {
    const e = { seq: ++this.seq, at: this.now(), ...body } as PaperEvent;
    this.events.push(e);
    this.bus.emit(this.paperId, e);
    const write = this.chain.then(() => this.papers.appendEvent(this.paperId, e));
    this.chain = write.catch(() => {});
    await write;
    return e;
  }
}

/**
 * Sets a paper: reads each source, has the writer draft two or three candidates, drops any
 * whose quote isn't really in the text, rewrites two-part ones as a single question, has a
 * model from another provider answer up to two per source blind and strikes the ones it gets
 * right, falls back on the held drafts if too few survive, then picks the final paper. Every
 * step is an event.
 */
export async function setPaper(paper: Paper, deps: SetterDeps, release: () => Promise<void>, log?: EventLog): Promise<Paper> {
  const now = deps.now ?? Date.now;
  const t = { ...TIMEOUTS, ...deps.timeouts };
  const events = log ?? new EventLog(paper.id, deps.papers, deps.bus, now);
  const stats = paper.stats;
  let n = paper.candidates.length;

  const record = async (usage: Usage, purpose: string, estimated = false) => {
    stats.credits += creditsFor(usage.model, usage.inTok, usage.outTok);
    await deps.budget.record(usage, purpose, paper.id, estimated);
  };

  /** Runs one model call with a timeout; a timed-out call is booked at an assumed cost. */
  async function call<T extends { usage: Usage }>(purpose: keyof typeof TIMEOUT_USAGE, ms: number, what: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      const r = await withTimeout(what, ms, fn);
      await record(r.usage, purpose);
      return r;
    } catch (e) {
      if (e instanceof TimeoutError) await record(TIMEOUT_USAGE[purpose], purpose, true);
      throw e;
    }
  }

  /**
   * The checks with no model in them, in the cheaper order: a draft whose line isn't in the
   * text is dropped (fixing it would mean reading the source again); a two-part draft gets one
   * short rewrite that needs no source, and the rewrite must pass the same check. Returns the
   * candidate if it's fit for the blind test.
   */
  async function screenDraft(src: PaperSource, d: Draft): Promise<Candidate | null> {
    const c: Candidate = { ...d, id: `q${++n}`, sourceId: src.id, state: "drafted", check: src.basis === "memory" ? "memory" : "read-checked" };
    paper.candidates.push(c);
    stats.drafted++;
    await events.emit({ type: "question.drafted", questionId: c.id, sourceId: src.id, kind: c.kind, question: c.question });

    if (src.basis === "memory") c.quote = "";
    else if (!quoteFound(c.quote, src.text ?? "")) {
      c.state = "quoteMissing";
      stats.quoteMissing++;
      await events.emit({ type: "question.quoteMissing", questionId: c.id, sourceId: src.id });
      return null;
    }

    const shape = questionShape(c.question);
    if (!shape) return c;
    const reject = async (reason: string, detail?: string) => {
      c.state = "rejectedShape";
      c.reason = reason;
      stats.rejectedShape++;
      await events.emit({ type: "question.rejectedShape", questionId: c.id, sourceId: src.id, reason, ...(detail ? { detail } : {}) });
      return null;
    };
    if (!rewritesFor(paper.sources.length)) return reject(shape);
    let fixed: { question: string; answerKey: string };
    try {
      fixed = await call("rewrite", t.rewrite, "the rewrite", (signal) => deps.board.rewrite({ question: c.question, answerKey: c.answerKey, quote: c.quote }, signal));
    } catch (e) {
      return reject(`${shape}; the rewrite didn't come back`, errorText(e));
    }
    if (fixed.question.trim().length < 8) return reject(`${shape}; the rewrite didn't give one question`);
    if (questionShape(fixed.question)) return reject(`${shape}, even after a rewrite`);
    c.repairedFrom = c.question;
    c.question = fixed.question.trim();
    c.answerKey = fixed.answerKey.trim() || c.answerKey;
    stats.repaired = (stats.repaired ?? 0) + 1;
    await events.emit({ type: "question.repaired", questionId: c.id, sourceId: src.id, question: c.question, reason: shape });
    return c;
  }

  /** The blind test: a model from another provider answers without the text; a right answer strikes the question. */
  async function blindTest(src: PaperSource, c: Candidate): Promise<void> {
    if (c.state === "held") stats.held = Math.max(0, (stats.held ?? 0) - 1);
    if (src.basis === "memory") {
      c.state = "accepted";
      stats.accepted++;
      await events.emit({ type: "question.accepted", questionId: c.id, sourceId: src.id, probability: null, check: "memory" });
      return;
    }
    const drop = async (reason: string, e: unknown) => {
      c.state = "dropped";
      c.reason = reason;
      stats.dropped++;
      await events.emit({ type: "question.dropped", questionId: c.id, sourceId: src.id, reason, detail: errorText(e) });
    };
    try {
      const blind = await call("blind", t.blind, "the blind examiner", (signal) => deps.board.answerBlind(c.question, signal));
      c.blindAnswer = blind.answer;
    } catch (e) {
      return drop("the blind examiner didn't answer, so this question couldn't be checked", e);
    }
    try {
      const j = await call("judge", t.judge, "the judge", (signal) => deps.board.judgeBlind({ question: c.question, answerKey: c.answerKey, blindAnswer: c.blindAnswer! }, signal));
      c.blindProbability = j.probability;
    } catch (e) {
      return drop("the blind answer couldn't be judged, so this question couldn't be checked", e);
    }
    if (c.blindProbability >= 0.5) {
      c.state = "struckBlind";
      stats.struckBlind++;
      await events.emit({ type: "question.struckBlind", questionId: c.id, sourceId: src.id, blindAnswer: c.blindAnswer, probability: c.blindProbability });
    } else {
      c.state = "accepted";
      stats.accepted++;
      await events.emit({ type: "question.accepted", questionId: c.id, sourceId: src.id, probability: c.blindProbability, check: "read-checked" });
    }
  }

  /** Two of the fit drafts go to the blind test, of different kinds when possible; the rest are held. */
  function pickForTest(fit: Candidate[]): Candidate[] {
    const first = fit[0];
    if (!first) return [];
    const second = fit.find((c) => c !== first && c.kind !== first.kind) ?? fit.find((c) => c !== first);
    return [first, second].filter((c): c is Candidate => !!c).slice(0, TESTED_PER_SOURCE);
  }

  async function processSource(src: PaperSource): Promise<void> {
    if (src.basis === "url") {
      let r: ReadResult;
      try {
        r = await withTimeout("reading the page", t.read, () => deps.read(src.url!));
      } catch (e) {
        r = { ok: false, reason: e instanceof TimeoutError ? "timed out" : "couldn't load the page" };
      }
      if (!r.ok) {
        src.status = "unreadable";
        src.reason = r.reason;
        stats.unreadable++;
        await events.emit({ type: "source.unreadable", sourceId: src.id, title: shareTitle(src), site: siteOf(src.url), reason: r.reason });
        return;
      }
      src.title = r.title.slice(0, 200);
      src.author = r.byline?.slice(0, 120);
      src.chars = r.text.length;
      src.text = windowText(r.text, src.url!, windowFor(paper.sources.length));
    }
    src.status = "read";
    stats.read++;
    await events.emit({ type: "source.read", sourceId: src.id, title: src.title, chars: src.chars, basis: src.basis });

    let drafts: Draft[];
    try {
      const r = await call("draft", t.draft, "the writer", (signal) =>
        deps.board.draft({ title: src.title, author: src.author, text: src.text, basis: src.basis, count: draftsFor(paper.sources.length) }, signal),
      );
      drafts = r.drafts;
    } catch (e) {
      src.status = "failed";
      src.reason = e instanceof TimeoutError ? "the writer ran out of time" : "the writer couldn't set questions from this one";
      await events.emit({ type: "source.failed", sourceId: src.id, title: src.title, reason: src.reason, detail: errorText(e) });
      return;
    }
    if (!drafts.length) {
      src.status = "failed";
      src.reason = src.basis === "memory" ? "the examiner doesn't know this book well enough to set questions on it" : "the writer found nothing specific enough to ask about";
      await events.emit({ type: "source.failed", sourceId: src.id, title: src.title, reason: src.reason });
      return;
    }
    const fit = (await Promise.all(drafts.map((d) => screenDraft(src, d)))).filter((c): c is Candidate => !!c);
    const testing = pickForTest(fit);
    for (const c of fit.filter((x) => !testing.includes(x))) {
      c.state = "held";
      stats.held = (stats.held ?? 0) + 1;
      await events.emit({ type: "question.held", questionId: c.id, sourceId: src.id });
    }
    await Promise.all(testing.map((c) => blindTest(src, c)));
  }

  /**
   * A short paper doesn't fail while drafts are still held: blind-test them, the sources with
   * the fewest questions first, until the paper has enough or the reserve runs out.
   */
  async function useReserve(min: number): Promise<void> {
    for (;;) {
      const accepted = paper.candidates.filter((c) => c.state === "accepted").length;
      const held = paper.candidates.filter((c) => c.state === "held");
      if (accepted >= min || !held.length) return;
      const kept = (sid: string) => paper.candidates.filter((c) => c.sourceId === sid && c.state === "accepted").length;
      const next = held.sort((a, b) => kept(a.sourceId) - kept(b.sourceId)).slice(0, min - accepted);
      await Promise.all(next.map((c) => blindTest(paper.sources.find((s) => s.id === c.sourceId)!, c)));
    }
  }

  try {
    await mapLimit(paper.sources, deps.concurrency ?? 3, (src) => processSource(src));
    await useReserve(deps.minQuestions ?? MIN_QUESTIONS);
    paper.questionIds = selectQuestions(paper.candidates, paper.sources.map((s) => s.id), MAX_QUESTIONS);
    stats.selected = paper.questionIds.length;
    stats.credits = Math.round(stats.credits * 1e4) / 1e4;
    paper.finishedAt = now();
    const min = deps.minQuestions ?? MIN_QUESTIONS;
    if (paper.questionIds.length < min) {
      paper.status = "failed";
      paper.failure = `Only ${paper.questionIds.length} question${paper.questionIds.length === 1 ? "" : "s"} survived the board; a paper needs at least ${min}. Add more sources, or longer ones.`;
      paper.questionIds = [];
      await deps.papers.put(paper);
      await events.emit({ type: "paper.failed", reason: paper.failure, stats });
    } else {
      paper.status = "ready";
      await deps.papers.put(paper);
      await events.emit({ type: "paper.ready", questions: publicQuestions(paper), stats });
    }
  } catch (e) {
    console.error("paper", paper.id, e);
    paper.status = "failed";
    paper.failure = "The board stopped unexpectedly while setting this paper.";
    paper.finishedAt = now();
    await deps.papers.put(paper).catch(() => {});
    await events.emit({ type: "paper.failed", reason: paper.failure, stats }).catch(() => {});
  } finally {
    await deps.papers.seal(paper.id, events.events).catch(() => {});
    await release().catch(() => {});
  }
  return paper;
}
