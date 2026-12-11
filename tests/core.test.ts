import { describe, expect, it } from "vitest";
import { Budget, BudgetClosed, creditsFor, estimatePaper } from "../server/budget.ts";
import { MemoryKV } from "../server/kv.ts";
import { Limits } from "../server/limits.ts";
import { normalise, quoteFound } from "../server/quote.ts";
import { selectQuestions } from "../server/select.ts";
import type { Candidate } from "../server/types.ts";

describe("quote check", () => {
  const text = "The culprit turned out to be a single query parameter. Our marketing pages appended “utm_campaign” to every internal link — and the cache key included the full query string.";

  it("normalises quotes, dashes, case and whitespace", () => {
    expect(normalise("  “Hello” —  World…​ ")).toBe('"hello" - world...');
  });

  it("finds verbatim quotes despite typography and wrapping quote marks", () => {
    expect(quoteFound("The culprit turned out to be a single query parameter.", text)).toBe(true);
    expect(quoteFound('"Our marketing pages appended "utm_campaign" to every internal link - and the cache key"', text)).toBe(true);
    expect(quoteFound("our   MARKETING pages\nappended", text)).toBe(true);
  });

  it("rejects paraphrases, stitched quotes and quotes too short to prove anything", () => {
    expect(quoteFound("The culprit was one query parameter.", text)).toBe(false);
    expect(quoteFound("single query parameter ... full query string", text)).toBe(false);
    expect(quoteFound("the cache", text)).toBe(false);
    expect(quoteFound("", text)).toBe(false);
  });
});

const cand = (id: string, sourceId: string, state: Candidate["state"], blindProbability?: number, check: Candidate["check"] = "read-checked"): Candidate => ({
  id,
  sourceId,
  state,
  check,
  blindProbability,
  question: `Q ${id}`,
  answerKey: "k",
  quote: "q",
  kind: "recall",
});

describe("selectQuestions", () => {
  it("takes one per source first (hardest to guess blind), then fills, in paper order", () => {
    const cs = [
      cand("a1", "s1", "accepted", 0.3),
      cand("a2", "s1", "accepted", 0.1),
      cand("b1", "s2", "struckBlind", 0.9),
      cand("b2", "s2", "accepted", 0.2),
      cand("c1", "s3", "accepted", 0.4),
      cand("c2", "s3", "quoteMissing"),
    ];
    expect(selectQuestions(cs, ["s1", "s2", "s3"], 4)).toEqual(["a1", "a2", "b2", "c1"]);
    expect(selectQuestions(cs, ["s1", "s2", "s3"], 2)).toEqual(["a2", "b2"]);
  });

  it("never takes more than max and prefers read-checked over memory questions", () => {
    const cs = [cand("m1", "s1", "accepted", undefined, "memory"), cand("m2", "s1", "accepted", undefined, "memory"), cand("r1", "s2", "accepted", 0.45)];
    expect(selectQuestions(cs, ["s1", "s2"], 1)).toEqual(["r1"]);
    expect(selectQuestions(cs, ["s1", "s2"], 8)).toEqual(["m1", "m2", "r1"]);
  });

  it("caps the paper at eight", () => {
    const cs = Array.from({ length: 20 }, (_, i) => cand(`x${i}`, `s${i % 10}`, "accepted", 0.1));
    expect(selectQuestions(cs, Array.from({ length: 10 }, (_, i) => `s${i}`))).toHaveLength(8);
  });
});

describe("budget ledger", () => {
  const now = () => Date.UTC(2026, 11, 11, 12);

  it("prices calls in credits (180 per dollar) and overprices unknown models", () => {
    expect(creditsFor("claude-haiku-5-5", 1_000_000, 0)).toBeCloseTo(18);
    expect(creditsFor("gpt-6-luna", 0, 1_000_000)).toBeCloseTo(90);
    expect(creditsFor("mystery-model", 1000, 1000)).toBeGreaterThan(creditsFor("claude-haiku-5-5", 1000, 1000) * 10);
  });

  it("estimates both paper sizes inside the 0.8 credit target", () => {
    const est = (n: number, window: number) => estimatePaper(Array.from({ length: n }, () => ({ basis: "text" as const, chars: 20000 })), window);
    expect(est(6, 5000)).toBeGreaterThan(0.3);
    expect(est(6, 5000)).toBeLessThanOrEqual(0.8);
    // a full paper of eight reads shorter windows to stay inside the target
    expect(est(8, 3500)).toBeLessThanOrEqual(0.8);
    expect(est(8, 3500)).toBeGreaterThan(est(6, 5000));
    expect(estimatePaper([{ basis: "memory", chars: 0 }])).toBeLessThan(est(1, 5000));
  });

  it("holds more per source on a short paper, which drafts three and may test its reserve", () => {
    const per = (n: number) => estimatePaper(Array.from({ length: n }, () => ({ basis: "text" as const, chars: 20000 }))) / n;
    expect(per(3)).toBeGreaterThan(per(6));
    expect(estimatePaper(Array.from({ length: 5 }, () => ({ basis: "text" as const, chars: 20000 })))).toBeLessThanOrEqual(0.8);
    expect(estimatePaper(Array.from({ length: 8 }, () => ({ basis: "text" as const, chars: 20000 })), 3500)).toBeLessThanOrEqual(0.8);
  });

  it("sums this month's entries from their keys and ignores other months", async () => {
    const kv = new MemoryKV();
    const budget = new Budget(kv, { cap: 25, reserveForMarking: 2, now });
    await budget.record({ model: "claude-haiku-5-5", inTok: 2000, outTok: 400 }, "draft", "p1");
    await budget.record({ model: "gpt-6-luna", inTok: 150, outTok: 0 }, "judge", "p1");
    await kv.set("ledger/2026-11/1700000000000-zzzzzz-9000000", { credits: 9 });
    const expected = creditsFor("claude-haiku-5-5", 2000, 400) + creditsFor("gpt-6-luna", 150, 0);
    expect(await budget.spent()).toBeCloseTo(expected, 5);
    const keys = await kv.list("ledger/2026-12/");
    expect(keys).toHaveLength(2);
    const entry = await kv.get<{ model: string; inTok: number; credits: number }>(keys[0]);
    expect(entry).toMatchObject({ inTok: expect.any(Number), model: expect.any(String), credits: expect.any(Number) });
  });

  it("refuses a paper that would cross the cap minus the marking reserve, but keeps marking open", async () => {
    const kv = new MemoryKV();
    const budget = new Budget(kv, { cap: 1, reserveForMarking: 0.5, now });
    await kv.set("ledger/2026-12/1765000000000-aaaaaa-400000", { credits: 0.4 });
    await expect(budget.hold("paper-1", 0.2, "paper")).rejects.toBeInstanceOf(BudgetClosed);
    const release = await budget.hold("mark-1", 0.2, "mark");
    expect(await budget.spent()).toBeCloseTo(0.6);
    await release();
    expect(await budget.spent()).toBeCloseTo(0.4);
    expect(await budget.status()).toEqual({ spentCredits: 0.4, capCredits: 1, open: false, markingOpen: true });
  });

  it("counts holds while a job runs so two jobs can't both squeeze under the cap", async () => {
    const kv = new MemoryKV();
    const budget = new Budget(kv, { cap: 1, reserveForMarking: 0, now });
    await budget.hold("p1", 0.6, "paper");
    await expect(budget.hold("p2", 0.6, "paper")).rejects.toBeInstanceOf(BudgetClosed);
  });

  it("forgets holds left behind by a job that died", async () => {
    const kv = new MemoryKV();
    let t = now();
    const budget = new Budget(kv, { cap: 1, reserveForMarking: 0, now: () => t });
    await budget.hold("p1", 0.6, "paper");
    t += 31 * 60_000;
    expect(await budget.spent()).toBe(0);
  });
});

describe("visitor limits", () => {
  it("allows a fixed number per visitor per day", async () => {
    const kv = new MemoryKV();
    let t = Date.UTC(2026, 11, 11, 9);
    const limits = new Limits(kv, () => t);
    expect(await limits.take("v1", "paper", 2)).toBe(true);
    expect(await limits.take("v1", "paper", 2)).toBe(true);
    expect(await limits.take("v1", "paper", 2)).toBe(false);
    expect(await limits.take("v2", "paper", 2)).toBe(true);
    t += 24 * 3600_000;
    expect(await limits.take("v1", "paper", 2)).toBe(true);
  });
});
