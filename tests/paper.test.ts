import { describe, expect, it } from "vitest";
import { Budget } from "../server/budget.ts";
import type { ReadResult } from "../server/extract.ts";
import { MemoryKV } from "../server/kv.ts";
import { newPaper, publicPaper, setPaper, type SourceInput } from "../server/paper.ts";
import { EventBus, PaperStore } from "../server/papers.ts";
import { publicEvent } from "../server/share.ts";
import { ScriptedBoard, type Script } from "../server/scripted.ts";
import type { Draft, PaperEvent } from "../server/types.ts";

const ARTICLE =
  "For most of last year our edge cache hit rate sat at 61 percent, and nobody could say why. " +
  "The culprit turned out to be a single query parameter that marketing appended to every internal link. " +
  "Because the cache key included the full query string, the same page was stored under 1,400 different keys. " +
  "Within a week the hit rate climbed from 61 to 83 percent, and origin egress fell by 58 percent.";

const text = (title: string, body = ARTICLE): SourceInput => ({ origin: "notes", basis: "text", title, text: body });

function rig(script: Script = {}, read?: (url: string) => Promise<ReadResult>) {
  const kv = new MemoryKV();
  const board = new ScriptedBoard(script);
  const budget = new Budget(kv, { cap: 25, reserveForMarking: 2 });
  const papers = new PaperStore(kv);
  const bus = new EventBus();
  const deps = { board, budget, papers, bus, read: read ?? (async () => ({ ok: false as const, reason: "offline" })), timeouts: { draft: 500, blind: 500, judge: 500, read: 500 } };
  return { kv, board, budget, papers, bus, deps };
}

async function run(sources: SourceInput[], script?: Script, read?: (url: string) => Promise<ReadResult>) {
  const r = rig(script, read);
  const paper = newPaper({ id: "paper-1", title: "My 2026", sources }, Date.now());
  await r.papers.create(paper);
  const seen: PaperEvent[] = [];
  r.bus.on(paper.id, (e) => seen.push(e));
  let released = false;
  const done = await setPaper(paper, r.deps, async () => {
    released = true;
  });
  return { ...r, done, seen, released: () => released };
}

/** A writer that drafts one honest question and one with a doctored quote per source. */
const honestAndDoctored: Script = {
  draft: (input) => [
    { question: `In ${input.title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" },
    { question: `In ${input.title}, what was the fix?`, answerKey: "normalising keys", quote: "We normalised every cache key at the edge.", kind: "explain" },
  ],
};

describe("setting a paper", () => {
  it("drafts, drops quotes that aren't in the text, strikes what a blind model gets right, keeps the rest", async () => {
    const script: Script = {
      ...honestAndDoctored,
      blind: (q) => (q.includes("Second") ? "It was stored under 1,400 keys." : "Maybe ten?"),
      judge: ({ blindAnswer }) => (blindAnswer.includes("1,400") ? 0.93 : 0.08),
    };
    const { done, seen, released, kv, papers } = await run([text("First"), text("Second"), text("Third"), text("Fourth")], script);

    expect(done.status).toBe("ready");
    expect(done.stats).toMatchObject({ sources: 4, read: 4, drafted: 8, quoteMissing: 4, struckBlind: 1, accepted: 3, selected: 3, dropped: 0 });
    expect(done.stats.credits).toBe(0); // the scripted board is free

    const types = seen.map((e) => e.type);
    expect(types.filter((t) => t === "source.read")).toHaveLength(4);
    expect(types.filter((t) => t === "question.drafted")).toHaveLength(8);
    expect(types.filter((t) => t === "question.quoteMissing")).toHaveLength(4);
    expect(types.at(-1)).toBe("paper.ready");
    const struck = seen.find((e) => e.type === "question.struckBlind");
    expect(struck).toMatchObject({ blindAnswer: "It was stored under 1,400 keys.", probability: 0.93 });

    // sequence numbers are gapless and persisted, so a reload replays exactly this
    expect(seen.map((e) => e.seq)).toEqual(seen.map((_, i) => i + 1));
    expect((await papers.events("paper-1")).map((e) => e.type)).toEqual(types);
    expect(released()).toBe(true);
    expect(await kv.get("papers/paper-1")).toMatchObject({ status: "ready" });
  });

  it("never sends answer keys or quotes before marking", async () => {
    const { done, seen } = await run([text("A"), text("B"), text("C")], honestAndDoctored);
    const ready = seen.find((e) => e.type === "paper.ready")!;
    const wire = JSON.stringify([ready, publicPaper(done, Date.now()), seen.filter((e) => e.type !== "question.struckBlind")]);
    expect(wire).not.toContain("1,400 different keys");
    expect(wire).not.toContain("answerKey");
    expect(wire).not.toContain('"quote"');
  });

  it("lists what became of every draft, showing a struck question's line only where links are public", async () => {
    const script: Script = {
      draft: (input) => [
        { question: `In ${input.title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" },
        { question: `In ${input.title}, what did the hit rate climb to?`, answerKey: "83 percent", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" },
        { question: `In ${input.title}, what was cached and what was the fix?`, answerKey: "pages; keys", quote: "the same page was stored under 1,400 different keys.", kind: "explain" },
      ],
      blind: (q) => (q.includes("keys") ? "Around 1,400 keys." : "Maybe 70 percent?"),
      judge: ({ blindAnswer }) => (blindAnswer.includes("1,400") ? 0.91 : 0.04),
      rewrite: (x) => ({ question: x.question, answerKey: x.answerKey }),
    };
    const { done } = await run([text("A"), text("B"), text("C")], script);
    const hidden = publicPaper(done, Date.now()).drafts;
    expect(hidden).toHaveLength(9);
    const struck = hidden.find((d) => d.state === "struckBlind")!;
    expect(struck).toMatchObject({ onPaper: false, probability: 0.91, blindAnswer: "Around 1,400 keys." });
    expect(struck.quote).toBeUndefined();
    const kept = hidden.find((d) => d.state === "accepted" && d.onPaper)!;
    expect(kept).toMatchObject({ probability: 0.04 });
    expect(kept.blindAnswer).toBeUndefined();
    expect(kept.quote).toBeUndefined();
    expect(hidden.find((d) => d.state === "rejectedShape")!.reason).toMatch(/two/);
    expect(JSON.stringify(hidden)).not.toMatch(/answerKey|83 percent"|Maybe 70/);

    const shown = publicPaper({ ...done, publicLinks: true }, Date.now()).drafts;
    expect(shown.find((d) => d.state === "struckBlind")!.quote).toBe("the same page was stored under 1,400 different keys.");
    expect(shown.filter((d) => d.state === "accepted").every((d) => d.quote === undefined && d.blindAnswer === undefined)).toBe(true);
  });

  it("selects at most eight, one per source first", async () => {
    const sources = Array.from({ length: 10 }, (_, i) => text(`S${i}`));
    const script: Script = {
      draft: (input) => [
        { question: `${input.title}: keys?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" },
        { question: `${input.title}: hit rate after?`, answerKey: "83 percent", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" },
      ],
      judge: () => 0.1,
    };
    const { done } = await run(sources, script);
    expect(done.stats.accepted).toBe(20);
    expect(done.questionIds).toHaveLength(8);
    const perSource = new Set(done.questionIds.map((id) => done.candidates.find((c) => c.id === id)!.sourceId));
    expect(perSource.size).toBe(8);
  });

  it("reads links, keeps unreadable ones as honest events, and windows long articles", async () => {
    const long = Array.from({ length: 300 }, (_, i) => `Paragraph ${i} explains one more idea about caching in depth.`).join("\n\n") + " " + ARTICLE;
    const read = async (url: string): Promise<ReadResult> =>
      url.includes("paywalled") ? { ok: false, reason: "paywall: only the opening is free" } : { ok: true, title: "Cache misses", byline: "Dana", text: url.includes("long") ? long : ARTICLE };
    const sources: SourceInput[] = [
      { origin: "links", basis: "url", title: "eng.example.com/a", url: "https://eng.example.com/a" },
      { origin: "links", basis: "url", title: "news.example.com/paywalled", url: "https://news.example.com/paywalled" },
      { origin: "links", basis: "url", title: "eng.example.com/long", url: "https://eng.example.com/long" },
      text("Notes"),
    ];
    const { done, seen } = await run(sources, { ...honestAndDoctored, judge: () => 0.1 }, read);
    // events are public: an unread link shows only its site, never its path
    expect(seen.find((e) => e.type === "source.unreadable")).toMatchObject({ reason: "paywall: only the opening is free", site: "news.example.com", title: "news.example.com" });
    expect(JSON.stringify(seen)).not.toContain("paywalled");
    const first = seen.find((e) => e.type === "source.read" && e.sourceId === "s1");
    expect(first).toMatchObject({ title: "Cache misses", chars: ARTICLE.length });
    const longSrc = done.sources.find((s) => s.url?.includes("long"))!;
    expect(longSrc.chars).toBe(long.length);
    expect(longSrc.text!.length).toBeLessThanOrEqual(5000);
    expect(done.stats).toMatchObject({ read: 3, unreadable: 1 });
  });

  it("strips the full link from unreadable events stored by older builds", () => {
    const legacy = { seq: 19, at: 1, type: "source.unreadable", sourceId: "s6", title: "nytimes.com/2026/01/01/technology/ai.html", url: "https://www.nytimes.com/2026/01/01/technology/ai.html", reason: "page not found (404)" } as unknown as PaperEvent;
    const out = publicEvent(legacy);
    expect(JSON.stringify(out)).not.toContain("technology");
    expect(out).toMatchObject({ site: "nytimes.com", title: "nytimes.com", reason: "page not found (404)" });
  });

  it("rejects a two-part question the rewrite can't fix, with an honest event", async () => {
    const script: Script = {
      draft: (input) => [
        { question: `In ${input.title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" },
        { question: `In ${input.title}, what was the hit rate, and how fast did it climb?`, answerKey: "83 percent within a week", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" },
      ],
      rewrite: (x) => ({ question: x.question, answerKey: x.answerKey }),
      judge: () => 0.1,
    };
    const { done, seen, board } = await run([text("A"), text("B"), text("C")], script);
    expect(done.stats).toMatchObject({ drafted: 6, rejectedShape: 3, repaired: 0, accepted: 3 });
    expect(seen.filter((e) => e.type === "question.rejectedShape")).toHaveLength(3);
    expect(seen.find((e) => e.type === "question.rejectedShape")).toMatchObject({ reason: expect.stringMatching(/two questions/) });
    // one rewrite each, and rejected drafts never reach the examiner
    expect(board.calls.rewrite).toBe(3);
    expect(board.calls.blind).toBe(3);
  });

  it("rewrites a two-part draft as one question, re-checks it and carries on", async () => {
    const script: Script = {
      draft: (input) => [
        { question: `In ${input.title}, what was the hit rate, and how fast did it climb?`, answerKey: "83 percent within a week", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" },
      ],
      rewrite: (x) => ({ question: x.question.replace(/, and how fast did it climb\?$/, "?"), answerKey: "83 percent" }),
      judge: () => 0.1,
    };
    const { done, seen } = await run([text("A"), text("B"), text("C")], script);
    expect(done.status).toBe("ready");
    expect(done.stats).toMatchObject({ drafted: 3, repaired: 3, rejectedShape: 0, accepted: 3 });
    const fixed = seen.find((e) => e.type === "question.repaired");
    expect(fixed).toMatchObject({ question: "In A, what was the hit rate?", reason: expect.stringMatching(/two questions/) });
    const c = done.candidates[0];
    expect(c).toMatchObject({ question: "In A, what was the hit rate?", answerKey: "83 percent", repairedFrom: "In A, what was the hit rate, and how fast did it climb?" });
    expect(publicPaper(done, Date.now()).drafts[0]).toMatchObject({ repaired: true });
  });

  it("drops a draft whose line isn't in the piece without trying to rewrite it", async () => {
    const script: Script = {
      draft: (input) => [
        { question: `In ${input.title}, what was fixed, and when?`, answerKey: "keys", quote: "We normalised every cache key at the edge.", kind: "recall" },
        ...(honestAndDoctored.draft!(input) as Draft[]).slice(0, 1),
      ],
      judge: () => 0.1,
    };
    const { done, board } = await run([text("A"), text("B"), text("C")], script);
    expect(done.stats).toMatchObject({ quoteMissing: 3, repaired: 0, rejectedShape: 0 });
    expect(board.calls.rewrite).toBe(0);
  });

  it("drafts three per source on a short paper, blind-tests two of different kinds and holds the third", async () => {
    const three = (title: string) => [
      { question: `In ${title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" as const },
      { question: `In ${title}, what was the hit rate at first?`, answerKey: "61 percent", quote: "For most of last year our edge cache hit rate sat at 61 percent, and nobody could say why.", kind: "recall" as const },
      { question: `In ${title}, why was one page stored many times?`, answerKey: "the cache key included the full query string", quote: "Because the cache key included the full query string, the same page was stored under 1,400 different keys.", kind: "explain" as const },
    ];
    const asked: number[] = [];
    const script: Script = {
      draft: (input) => {
        asked.push(input.count);
        return three(input.title);
      },
      judge: () => 0.1,
    };
    const { done, seen, board } = await run([text("A"), text("B"), text("C")], script);
    expect(asked).toEqual([3, 3, 3]);
    expect(board.calls.blind).toBe(6);
    expect(done.stats).toMatchObject({ drafted: 9, accepted: 6, held: 3 });
    // the two tested from each source are of different kinds
    for (const sid of ["s1", "s2", "s3"]) {
      const tested = done.candidates.filter((c) => c.sourceId === sid && c.state === "accepted");
      expect(new Set(tested.map((c) => c.kind)).size).toBe(2);
    }
    expect(seen.filter((e) => e.type === "question.held")).toHaveLength(3);
    expect(publicPaper(done, Date.now()).drafts.filter((d) => d.state === "held")).toHaveLength(3);
  });

  it("asks for two per source on a long paper and skips rewrites, so it stays inside its cost", async () => {
    const asked: number[] = [];
    const script: Script = {
      draft: (input) => {
        asked.push(input.count);
        return [
          { question: `In ${input.title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" },
          { question: `In ${input.title}, what was the hit rate, and how fast did it climb?`, answerKey: "83 percent within a week", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" },
        ];
      },
      judge: () => 0.1,
    };
    const { done, board } = await run(Array.from({ length: 6 }, (_, i) => text(`S${i}`)), script);
    expect(new Set(asked)).toEqual(new Set([2]));
    expect(board.calls.rewrite).toBe(0);
    expect(done.stats).toMatchObject({ rejectedShape: 6, repaired: 0 });
  });

  it("blind-tests the held questions before giving up on a short paper", async () => {
    const three = (title: string) => [
      { question: `In ${title}, how many keys was one page stored under?`, answerKey: "1,400", quote: "the same page was stored under 1,400 different keys.", kind: "recall" as const },
      { question: `In ${title}, why was one page stored many times?`, answerKey: "the cache key included the full query string", quote: "Because the cache key included the full query string, the same page was stored under 1,400 different keys.", kind: "explain" as const },
      { question: `In ${title}, what did the hit rate climb to?`, answerKey: "83 percent", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "recall" as const },
    ];
    // the blind examiner gets the first two from every source right; only the held ones survive
    const script: Script = { draft: (input) => three(input.title), blind: (q) => (q.includes("climb") ? "No idea." : "It's 1,400; the cache key included the full query string."), judge: ({ blindAnswer }) => (blindAnswer === "No idea." ? 0.05 : 0.95) };
    const { done, seen, board } = await run([text("A"), text("B"), text("C")], script);
    expect(done.status).toBe("ready");
    expect(done.stats).toMatchObject({ struckBlind: 6, accepted: 3, held: 0 });
    expect(board.calls.blind).toBe(9);
    const order = seen.map((e) => e.type);
    expect(order.lastIndexOf("question.held")).toBeLessThan(order.lastIndexOf("question.accepted"));
  });

  it("doesn't spend on held questions when the paper already has enough", async () => {
    const script: Script = {
      draft: (input) => [
        ...(honestAndDoctored.draft!(input) as Draft[]).slice(0, 1),
        { question: `In ${input.title}, what did the hit rate climb to?`, answerKey: "83 percent", quote: "Within a week the hit rate climbed from 61 to 83 percent", kind: "explain" },
        { question: `In ${input.title}, what was the hit rate at first?`, answerKey: "61 percent", quote: "For most of last year our edge cache hit rate sat at 61 percent, and nobody could say why.", kind: "recall" },
      ],
      judge: () => 0.1,
    };
    const { done, board } = await run([text("A"), text("B")], script);
    expect(done.status).toBe("ready");
    expect(board.calls.blind).toBe(4);
    expect(done.stats.held).toBe(2);
  });

  it("reads a shorter window of each source when a paper has more than six", async () => {
    const long = Array.from({ length: 400 }, (_, i) => `Sentence ${i} makes one more specific point about caching.`).join(" ");
    const seven = Array.from({ length: 7 }, (_, i) => text(`S${i}`, long));
    const six = seven.slice(0, 6);
    expect(Math.max(...newPaper({ id: "x", title: "t", sources: six }, 0).sources.map((s) => s.text!.length))).toBeGreaterThan(4000);
    expect(Math.max(...newPaper({ id: "y", title: "t", sources: seven }, 0).sources.map((s) => s.text!.length))).toBeLessThanOrEqual(3500);
  });

  it("turns a writer failure into an honest event and carries on", async () => {
    const script: Script = {
      draft: (input) => {
        if (input.title === "Broken") throw new Error("overloaded");
        return honestAndDoctored.draft!(input);
      },
      judge: () => 0.1,
    };
    const { done, seen } = await run([text("Broken"), text("A"), text("B"), text("C")], script);
    expect(seen.find((e) => e.type === "source.failed")).toMatchObject({ title: "Broken", detail: "overloaded" });
    expect(done.status).toBe("ready");
    expect(done.sources[0].status).toBe("failed");
  });

  it("drops a question whose blind check failed instead of guessing", async () => {
    const script: Script = { ...honestAndDoctored, blind: (q) => (q.includes("In A,") ? new Promise(() => {}) : "No idea"), judge: () => 0.1 };
    const { done, seen } = await run([text("A"), text("B"), text("C"), text("D")], script);
    expect(seen.find((e) => e.type === "question.dropped")).toMatchObject({ reason: expect.stringMatching(/blind examiner/) });
    expect(done.stats.dropped).toBe(1);
    expect(done.stats.accepted).toBe(3);
  });

  it("fails the paper honestly when fewer than three questions survive", async () => {
    const { done, seen } = await run([text("A"), text("B")], { ...honestAndDoctored, judge: () => 0.1 });
    expect(done.status).toBe("failed");
    const last = seen.at(-1)!;
    expect(last.type).toBe("paper.failed");
    expect(last).toMatchObject({ reason: expect.stringMatching(/2 questions/) });
  });

  it("sets memory questions for title-only books without the read-check, labelled as such", async () => {
    const script: Script = {
      draft: (input) =>
        input.basis === "memory"
          ? [
              { question: `What does Santiago catch in ${input.title}?`, answerKey: "A giant marlin", quote: "", kind: "recall" },
              { question: `Who helps Santiago before he sails in ${input.title}?`, answerKey: "Manolin", quote: "", kind: "recall" },
            ]
          : [],
    };
    const { done, seen, board } = await run(
      [
        { origin: "goodreads", basis: "memory", title: "The Old Man and the Sea", author: "Ernest Hemingway" },
        { origin: "goodreads", basis: "memory", title: "Another Book", author: "Someone" },
      ],
      script,
    );
    expect(board.calls.blind).toBe(0);
    expect(seen.filter((e) => e.type === "question.accepted").every((e) => e.type === "question.accepted" && e.check === "memory" && e.probability === null)).toBe(true);
    expect(done.status).toBe("ready");
    expect(publicPaper(done, Date.now()).questions.every((q) => q.check === "memory")).toBe(true);
  });

  it("records every call in the ledger and the paper's own credits", async () => {
    const r = rig({ ...honestAndDoctored, judge: () => 0.1 });
    const paper = newPaper({ id: "p2", title: "t", sources: [text("A"), text("B"), text("C")] }, Date.now());
    await r.papers.create(paper);
    const done = await setPaper(paper, r.deps, async () => {});
    const ledger = await r.kv.list("ledger/");
    // 3 drafts + 3 blind answers + 3 judgements (the doctored quotes never reach the examiner)
    expect(ledger).toHaveLength(9);
    expect(done.stats.credits).toBe(0);
  });
});
