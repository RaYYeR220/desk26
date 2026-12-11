import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { MARKER, type Board } from "./board.ts";
import { Budget, BudgetClosed, creditsFor, estimatePaper, MARK_ESTIMATE } from "./budget.ts";
import type { ReadResult } from "./extract.ts";
import { checkUrl } from "./fetch.ts";
import type { KV } from "./kv.ts";
import { Limits } from "./limits.ts";
import { classRow, classStats, markAnswer, resitPick, transcriptFrom } from "./marking.ts";
import { EventLog, newPaper, publicPaper, setPaper } from "./paper.ts";
import { EventBus, PaperStore } from "./papers.ts";
import { publicEvent, siteOf } from "./share.ts";
import { SittingStore } from "./sittings.ts";
import { buildPreview, MAX_SOURCES, PreviewError } from "./sources/index.ts";
import type { Candidate, Mark, Paper, PaperEvent, Sitting, Transcript } from "./types.ts";
import { windowFor } from "./sources/window.ts";
import { dayOf, errorText, randomId, sha256 } from "./util.ts";

export interface AppDeps {
  /** The store for this deploy context (production and drafts never share data). */
  kv: () => Promise<KV>;
  board: Board;
  read: (url: string) => Promise<ReadResult>;
  /** A salted hash of the caller's IP, never the IP itself. */
  visitor: (req: Request) => string;
  background: (p: Promise<unknown>) => void;
  cap: number;
  reserveForMarking?: number;
  /** Lets the seed script name a paper (e.g. `netlify-2026`) and skip the daily paper limit. */
  seedToken?: string;
  limits?: Partial<{ papers: number; sittings: number; marks: number }>;
  now?: () => number;
  timeouts?: Partial<{ read: number; draft: number; blind: number; judge: number; mark: number }>;
  streamMs?: number;
  /** Extra non-secret facts for /api/health (which board, which store). */
  describe?: () => Record<string, string>;
}

const ORIGINS = ["links", "notes", "kindle", "bookmarks", "readwise", "goodreads"] as const;

const SourceInputSchema = z
  .object({
    origin: z.enum(ORIGINS),
    basis: z.enum(["text", "url", "memory"]),
    title: z.string().trim().min(1).max(300),
    author: z.string().trim().max(200).optional(),
    url: z.string().trim().max(2000).optional(),
    text: z.string().max(60_000).optional(),
    chars: z.number().int().min(0).max(50_000_000).optional(),
  })
  .superRefine((s, ctx) => {
    if (s.basis === "url") {
      const bad = s.url ? checkUrl(s.url) : "a link is missing";
      if (bad) ctx.addIssue({ code: "custom", message: `${s.title}: ${bad}` });
    }
    if (s.basis === "text" && (s.text ?? "").trim().length < 40) ctx.addIssue({ code: "custom", message: `${s.title}: too little text to ask about` });
  });

const PaperBody = z.object({
  title: z.string().trim().max(120).optional(),
  sources: z.array(SourceInputSchema).min(1).max(MAX_SOURCES),
  /** Seed only: the sources are public pages, so shared views may show full links. */
  publicLinks: z.boolean().optional(),
});

const CLOSED = {
  error: "closed",
  message: "The board has used this month's AI budget and is closed for new papers until next month. Papers already set can still be sat.",
};
const CLOSED_MARKING = {
  error: "closed",
  message: "The board has used this month's AI budget, so answers can't be marked until next month.",
};

const TERMINAL = new Set(["paper.ready", "paper.failed"]);

export function createApp(deps: AppDeps) {
  const app = new Hono().basePath("/api");
  const bus = new EventBus();
  const now = deps.now ?? Date.now;
  const limitsOf = { papers: 3, sittings: 20, marks: 80, ...deps.limits };
  const markTimeout = deps.timeouts?.mark ?? 20_000;

  const services = async () => {
    const kv = await deps.kv();
    return {
      kv,
      budget: new Budget(kv, { cap: deps.cap, reserveForMarking: deps.reserveForMarking ?? Math.min(3, deps.cap * 0.12), now }),
      papers: new PaperStore(kv),
      sittings: new SittingStore(kv),
      limits: new Limits(kv, now),
    };
  };

  const isSeed = (req: Request) => {
    const given = req.headers.get("x-desk26-seed") ?? "";
    const want = deps.seedToken ?? "";
    if (want.length < 24 || given.length !== want.length) return false;
    return timingSafeEqual(Buffer.from(given), Buffer.from(want));
  };

  /** Whoever holds the token returned when the paper was set sees its full links. */
  const isOwner = (req: Request, paper: Paper) => {
    const token = req.headers.get("x-desk26-owner");
    if (!token || !paper.ownerHash) return false;
    const a = Buffer.from(sha256(token));
    const b = Buffer.from(paper.ownerHash);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const linksFor = (req: Request, paper: Paper) => paper.publicLinks === true || isOwner(req, paper);

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal", message: "Something went wrong at the desk." }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true, at: new Date(now()).toISOString(), ...deps.describe?.() }));

  app.get("/budget", async (c) => {
    const { budget } = await services();
    c.header("Cache-Control", "no-store");
    return c.json(await budget.status());
  });

  app.post("/sources/preview", async (c) => {
    const parsed = z
      .object({ origin: z.enum(ORIGINS), content: z.string().min(1).max(8_000_000) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid", message: "Paste something or choose a file first." }, 400);
    try {
      return c.json(buildPreview(parsed.data.origin, parsed.data.content));
    } catch (e) {
      if (e instanceof PreviewError) return c.json({ error: "unreadable", message: e.message }, 400);
      throw e;
    }
  });

  app.post("/papers", async (c) => {
    const parsed = PaperBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => i.message).find((m) => !/^(Invalid|Expected|Too)/.test(m));
      return c.json({ error: "invalid", message: msg ?? `Pick between 1 and ${MAX_SOURCES} sources.` }, 400);
    }
    const s = await services();
    const seed = isSeed(c.req.raw);
    if (!seed && !(await s.limits.take(deps.visitor(c.req.raw), "paper", limitsOf.papers))) {
      return c.json({ error: "daily", message: `The board sets ${limitsOf.papers} papers per person per day. Come back tomorrow, or sit someone else's.` }, 429);
    }
    const id = randomId();
    const ownerToken = randomId();
    const estimate = estimatePaper(
      parsed.data.sources.map((x) => ({ basis: x.basis, chars: x.text?.length ?? x.chars ?? 0 })),
      windowFor(parsed.data.sources.length),
    );
    let release: () => Promise<void>;
    try {
      release = await s.budget.hold(id, estimate, "paper");
    } catch (e) {
      if (e instanceof BudgetClosed) return c.json(CLOSED, 409);
      throw e;
    }
    const paper = newPaper({ id, title: parsed.data.title ?? "", sources: parsed.data.sources }, now());
    paper.estimateCredits = Math.round(estimate * 1e4) / 1e4;
    paper.ownerHash = sha256(ownerToken);
    if (seed && parsed.data.publicLinks) paper.publicLinks = true;
    await s.papers.create(paper);
    const log = new EventLog(id, s.papers, bus, now);
    await log.emit({ type: "paper.started", title: paper.title, sources: paper.sources.length, estimateCredits: paper.estimateCredits });
    deps.background(setPaper(paper, { board: deps.board, budget: s.budget, papers: s.papers, bus, read: deps.read, now, timeouts: deps.timeouts }, release, log));
    return c.json({ paperId: id, ownerToken, estimateCredits: paper.estimateCredits }, 202);
  });

  app.get("/papers/:id", async (c) => {
    const { papers } = await services();
    const paper = await papers.get(c.req.param("id"));
    if (!paper) return c.json({ error: "not-found", message: "There's no paper here." }, 404);
    return c.json(publicPaper(paper, now(), { links: linksFor(c.req.raw, paper) }));
  });

  app.get("/papers/:id/events", async (c) => {
    const { papers } = await services();
    const paper = await papers.get(c.req.param("id"));
    if (!paper) return c.json({ error: "not-found", message: "There's no paper here." }, 404);
    const paperId = paper.id;
    const startAfter = Number(c.req.query("after") ?? c.req.header("last-event-id") ?? 0) || 0;
    const maxMs = deps.streamMs ?? 10 * 60_000;

    return streamSSE(c, async (stream) => {
      let closed = false;
      stream.onAbort(() => {
        closed = true;
      });
      let after = startAfter;
      let done = false;
      const pending = new Map<number, PaperEvent>();
      let wake: (() => void) | null = null;
      const off = bus.on(paperId, (e) => {
        pending.set(e.seq, e);
        wake?.();
      });
      // Events go out strictly in sequence; anything early waits for the gap to fill.
      const flush = async () => {
        while (!closed && pending.has(after + 1)) {
          const e = pending.get(after + 1)!;
          pending.delete(after + 1);
          after = e.seq;
          await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(paper.publicLinks ? e : publicEvent(e)) });
          if (TERMINAL.has(e.type)) done = true;
        }
        for (const k of pending.keys()) if (k <= after) pending.delete(k);
      };
      const pull = async () => {
        for (const e of await papers.events(paperId, after)) pending.set(e.seq, e);
        await flush();
      };
      try {
        await pull();
        const started = Date.now();
        let lastPull = Date.now();
        let lastPing = Date.now();
        while (!closed && !done && Date.now() - started < maxMs) {
          await new Promise<void>((r) => {
            wake = r;
            setTimeout(r, 1000);
          });
          wake = null;
          await flush();
          // Another instance may be setting this paper; read its stored events now and then.
          if (!done && Date.now() - lastPull > 2500) {
            lastPull = Date.now();
            await pull();
          }
          if (!done && Date.now() - lastPing > 15_000) {
            lastPing = Date.now();
            await stream.writeSSE({ event: "ping", data: String(Date.now()) });
          }
        }
      } finally {
        off();
      }
    });
  });

  app.post("/papers/:id/alias", async (c) => {
    if (!isSeed(c.req.raw)) return c.json({ error: "forbidden" }, 403);
    const parsed = z.object({ alias: z.string().regex(/^[a-z0-9-]{3,40}$/) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const { papers } = await services();
    const paper = await papers.get(c.req.param("id"));
    if (!paper || paper.status !== "ready") return c.json({ error: "not-ready", message: "Only a finished paper can be published under a name." }, 409);
    paper.alias = parsed.data.alias;
    await papers.put(paper);
    await papers.setAlias(parsed.data.alias, paper.id);
    return c.json(publicPaper(paper, now(), { links: true }));
  });

  /**
   * Seed only: marks an answer to one of a set paper's questions without a sitting, so the
   * marker can be checked against pre-registered cases (scripts/eval-marking.ts). Every call
   * is on the ledger like any other.
   */
  app.post("/eval/mark", async (c) => {
    if (!isSeed(c.req.raw)) return c.json({ error: "forbidden" }, 403);
    const parsed = z
      .object({ paperId: z.string().max(64), questionId: z.string().max(20), answer: z.string().min(1).max(2000) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const s = await services();
    const paper = await s.papers.get(parsed.data.paperId);
    const cand = paper?.candidates.find((x) => x.id === parsed.data.questionId);
    if (!paper || !cand) return c.json({ error: "not-found", message: "No such question on that paper." }, 404);
    let release: () => Promise<void>;
    try {
      release = await s.budget.hold(`eval-${randomId()}`, MARK_ESTIMATE * 2, "mark");
    } catch (e) {
      if (e instanceof BudgetClosed) return c.json(CLOSED_MARKING, 409);
      throw e;
    }
    try {
      const r = await markAnswer(deps.board, cand, parsed.data.answer, { now, timeoutMs: markTimeout });
      if (r.usage) await s.budget.record(r.usage, "eval", paper.id);
      const { verdict, choice, probabilities, confidence, checks } = r.mark;
      return c.json({ marker: MARKER, verdict, choice, probabilities, confidence, checks, credits: r.usage ? creditsFor(r.usage.model, r.usage.inTok, r.usage.outTok) : 0 });
    } catch (e) {
      return c.json({ error: "marking-failed", message: "The marker didn't answer in time.", detail: errorText(e) }, 502);
    } finally {
      await release();
    }
  });

  app.get("/papers/:id/class", async (c) => {
    const { papers, sittings } = await services();
    const paper = await papers.get(c.req.param("id"));
    if (!paper) return c.json({ error: "not-found", message: "There's no paper here." }, 404);
    c.header("Cache-Control", "public, max-age=20");
    return c.json(classStats(paper, await sittings.classRows(paper.id)));
  });

  app.post("/papers/:id/sittings", async (c) => {
    const body = z.object({ name: z.string().trim().max(60).optional() }).safeParse(await c.req.json().catch(() => ({})));
    const s = await services();
    const paper = await s.papers.get(c.req.param("id"));
    if (!paper) return c.json({ error: "not-found", message: "There's no paper here." }, 404);
    if (paper.status !== "ready") return c.json({ error: "not-ready", message: "This paper isn't ready to sit." }, 409);
    if (!(await s.limits.take(deps.visitor(c.req.raw), "sitting", limitsOf.sittings))) {
      return c.json({ error: "daily", message: "That's a lot of sittings for one day. Come back tomorrow." }, 429);
    }
    const sitting: Sitting = { id: randomId(), paperId: paper.id, name: (body.success && body.data.name) || "Anonymous", startedAt: now() };
    await s.sittings.create(sitting);
    return c.json({ sittingId: sitting.id, paper: publicPaper(paper, now(), { links: linksFor(c.req.raw, paper) }) }, 201);
  });

  /** What a sitter learns about one marked question. */
  const reveal = (paper: Paper, c: Candidate, m: Mark, links: boolean) => {
    const src = paper.sources.find((s) => s.id === c.sourceId)!;
    return {
      questionId: c.id,
      verdict: m.verdict,
      choice: m.choice ?? null,
      probabilities: m.probabilities,
      confidence: m.confidence,
      checks: m.checks ?? null,
      dontRemember: m.dontRemember,
      answer: m.answer,
      answerKey: c.answerKey,
      quote: c.check === "memory" || !c.quote ? null : c.quote,
      check: c.check,
      sourceTitle: src.title,
      site: siteOf(src.url),
      url: links ? src.url : undefined,
      blindAnswer: c.blindAnswer ?? null,
    };
  };

  const loadSitting = async (sid: string) => {
    const s = await services();
    const sitting = await s.sittings.get(sid);
    if (!sitting) return null;
    const paper = await s.papers.get(sitting.paperId);
    return paper ? { s, sitting, paper } : null;
  };

  app.get("/sittings/:sid", async (c) => {
    const ctx = await loadSitting(c.req.param("sid"));
    if (!ctx) return c.json({ error: "not-found", message: "There's no sitting here." }, 404);
    const { s, sitting, paper } = ctx;
    const marks = await s.sittings.marks(sitting.id);
    return c.json({
      sitting,
      paper: publicPaper(paper, now(), { links: linksFor(c.req.raw, paper) }),
      marks: marks.map((m) => reveal(paper, paper.candidates.find((x) => x.id === m.questionId)!, m, linksFor(c.req.raw, paper))),
      transcriptId: await s.sittings.finishedAs(sitting.id),
    });
  });

  app.post("/sittings/:sid/answers", async (c) => {
    const parsed = z
      .object({ questionId: z.string().max(20), answer: z.string().max(2000).optional(), dontRemember: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid", message: "Answer the question, or say you don't remember." }, 400);
    const ctx = await loadSitting(c.req.param("sid"));
    if (!ctx) return c.json({ error: "not-found", message: "There's no sitting here." }, 404);
    const { s, sitting, paper } = ctx;
    const cand = paper.questionIds.includes(parsed.data.questionId) ? paper.candidates.find((x) => x.id === parsed.data.questionId) : undefined;
    if (!cand) return c.json({ error: "not-found", message: "That question isn't on this paper." }, 404);
    if (await s.sittings.finishedAs(sitting.id)) return c.json({ error: "finished", message: "This sitting is over; pens are down." }, 409);
    const links = linksFor(c.req.raw, paper);
    const existing = await s.sittings.getMark(sitting.id, cand.id);
    if (existing) return c.json(reveal(paper, cand, existing, links));

    const dontRemember = parsed.data.dontRemember === true || parsed.data.answer === "dont_remember";
    const answer = dontRemember ? null : (parsed.data.answer ?? "");
    let release: (() => Promise<void>) | null = null;
    if (answer && answer.trim()) {
      if (!(await s.limits.take(deps.visitor(c.req.raw), "mark", limitsOf.marks))) {
        return c.json({ error: "daily", message: "That's a lot of marking for one day. Come back tomorrow." }, 429);
      }
      try {
        release = await s.budget.hold(`${sitting.id}-${cand.id}`, MARK_ESTIMATE, "mark");
      } catch (e) {
        if (e instanceof BudgetClosed) return c.json(CLOSED_MARKING, 409);
        throw e;
      }
    }
    try {
      const r = await markAnswer(deps.board, cand, answer, { now, timeoutMs: markTimeout });
      if (r.usage) await s.budget.record(r.usage, "mark", sitting.id);
      await s.sittings.saveMark(sitting.id, r.mark);
      const saved = (await s.sittings.getMark(sitting.id, cand.id)) ?? r.mark;
      return c.json(reveal(paper, cand, saved, links));
    } catch (e) {
      return c.json({ error: "marking-failed", message: "The marker didn't answer in time. Your answer wasn't marked; try again.", detail: errorText(e) }, 502);
    } finally {
      await release?.();
    }
  });

  app.post("/sittings/:sid/finish", async (c) => {
    const body = z.object({ shareAnswers: z.boolean().optional() }).safeParse(await c.req.json().catch(() => ({})));
    const ctx = await loadSitting(c.req.param("sid"));
    if (!ctx) return c.json({ error: "not-found", message: "There's no sitting here." }, 404);
    const { s, sitting, paper } = ctx;
    const tid = await s.sittings.claimFinish(sitting.id, randomId());
    const existing = await s.sittings.transcript(tid);
    if (existing) return c.json(existing);
    const t = transcriptFrom(paper, sitting, await s.sittings.marks(sitting.id), { id: tid, finishedAt: now(), shareAnswers: body.success && body.data.shareAnswers === true });
    await s.sittings.putTranscript(t);
    await s.sittings.addClassRow(paper.id, classRow(t, sitting.id));
    return c.json(t);
  });

  app.get("/transcripts/:tid", async (c) => {
    const { sittings } = await services();
    const t = await sittings.transcript(c.req.param("tid"));
    if (!t) return c.json({ error: "not-found", message: "There's no transcript here." }, 404);
    return c.json(t);
  });

  const resitContext = async (sid: string) => {
    const ctx = await loadSitting(sid);
    if (!ctx) return null;
    const tid = await ctx.s.sittings.finishedAs(ctx.sitting.id);
    const t: Transcript | null = tid ? await ctx.s.sittings.transcript(tid) : null;
    return { ...ctx, t };
  };

  app.get("/sittings/:sid/resit", async (c) => {
    const ctx = await resitContext(c.req.param("sid"));
    if (!ctx) return c.json({ error: "not-found", message: "There's no sitting here." }, 404);
    if (!ctx.t) return c.json({ error: "not-finished", message: "Finish the paper first." }, 409);
    const day = dayOf(now());
    const pick = resitPick(ctx.t, day);
    if (!pick) return c.json({ day, question: null, message: "Nothing faded. Nothing to resit." });
    const done = await ctx.s.sittings.getResit(ctx.sitting.id, day);
    const cand = ctx.paper.candidates.find((x) => x.id === pick.questionId)!;
    return c.json({
      day,
      question: { id: pick.questionId, question: pick.question, kind: pick.kind, sourceTitle: pick.sourceTitle },
      result: done ? reveal(ctx.paper, cand, done.mark, linksFor(c.req.raw, ctx.paper)) : null,
    });
  });

  app.post("/sittings/:sid/resit", async (c) => {
    const parsed = z.object({ answer: z.string().max(2000).optional(), dontRemember: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const ctx = await resitContext(c.req.param("sid"));
    if (!ctx || !ctx.t) return c.json({ error: "not-found", message: "There's no finished sitting here." }, 404);
    const day = dayOf(now());
    const pick = resitPick(ctx.t, day);
    if (!pick) return c.json({ error: "none", message: "Nothing faded. Nothing to resit." }, 409);
    const cand = ctx.paper.candidates.find((x) => x.id === pick.questionId)!;
    const done = await ctx.s.sittings.getResit(ctx.sitting.id, day);
    if (done) return c.json(reveal(ctx.paper, cand, done.mark, linksFor(c.req.raw, ctx.paper)));
    const answer = parsed.data.dontRemember || parsed.data.answer === "dont_remember" ? null : (parsed.data.answer ?? "");
    let release: (() => Promise<void>) | null = null;
    if (answer && answer.trim()) {
      if (!(await ctx.s.limits.take(deps.visitor(c.req.raw), "mark", limitsOf.marks))) return c.json({ error: "daily", message: "Come back tomorrow." }, 429);
      try {
        release = await ctx.s.budget.hold(`${ctx.sitting.id}-resit`, MARK_ESTIMATE, "mark");
      } catch (e) {
        if (e instanceof BudgetClosed) return c.json(CLOSED_MARKING, 409);
        throw e;
      }
    }
    try {
      const r = await markAnswer(deps.board, cand, answer, { now, timeoutMs: markTimeout });
      if (r.usage) await ctx.s.budget.record(r.usage, "resit", ctx.sitting.id);
      await ctx.s.sittings.saveResit(ctx.sitting.id, { day, questionId: cand.id, mark: r.mark });
      return c.json(reveal(ctx.paper, cand, r.mark, linksFor(c.req.raw, ctx.paper)));
    } catch (e) {
      return c.json({ error: "marking-failed", message: "The marker didn't answer in time; try again.", detail: errorText(e) }, 502);
    } finally {
      await release?.();
    }
  });

  return app;
}
