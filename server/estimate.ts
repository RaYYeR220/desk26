import type { Basis } from "./types.ts";

// Prices and the paper estimate have no server dependencies, so the import screen can show
// the same estimate the board will hold before it starts.

/** Netlify bills AI Gateway calls in credits: 180 per dollar, successful requests only. */
export const CREDITS_PER_DOLLAR = 180;

/** Dollars per million tokens, from the gateway's price list. */
export const PRICES: Record<string, { in: number; out: number }> = {
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "gpt-6-luna": { in: 0.1, out: 0.5 },
  "gemini-3.1-flash-lite": { in: 0.25, out: 1.5 },
  // the offline board used in tests and local development
  scripted: { in: 0, out: 0 },
};
/** A model missing from the table is priced high on purpose, so the meter errs toward closing. */
const UNKNOWN = { in: 5, out: 25 };

export const creditsFor = (model: string, inTok: number, outTok: number) => {
  const p = PRICES[model] ?? UNKNOWN;
  return ((inTok * p.in + outTok * p.out) / 1e6) * CREDITS_PER_DOLLAR;
};

/** How much of one source the board reads when setting questions. */
export const WINDOW_CHARS = 5000;
/** Papers with more sources read a shorter window of each, so a paper stays within its cost. */
export const WINDOW_CHARS_MANY = 3500;
export const windowFor = (sources: number) => (sources > 6 ? WINDOW_CHARS_MANY : WINDOW_CHARS);

/**
 * How many questions the writer drafts per source. Short papers have few sources, so each one
 * drafts a spare; long papers have plenty to choose from and stay inside their cost with two.
 */
export const draftsFor = (sources: number) => (sources <= 5 ? 3 : 2);
/** Short papers also rewrite two-part drafts as one question; long ones have enough without. */
export const rewritesFor = (sources: number) => sources <= 5;
/** Below this many questions a paper isn't worth sitting. */
export const MIN_QUESTIONS = 3;

// Token budgets the estimate assumes per call, from the ledger of real papers (avg draft:
// ~1,320 prompt tokens + the text and ~324 out for two questions; blind 81 in / 39 out;
// judge 300 in), rounded up. A rewrite of a two-part draft reads only the draft itself, but
// the forced tool adds its own prompt: ~860 in and ~105 out on the first real rewrites.
const DRAFT_PROMPT_TOKENS = 1350;
const DRAFT_OUT_TOKENS: Record<number, number> = { 2: 340, 3: 520 };
const CHARS_PER_TOKEN = 3.8;
const BLIND = { inTok: 90, outTok: 50 };
const JUDGE = { inTok: 310, outTok: 0 };
const REWRITE = { inTok: 900, outTok: 110 };
/** Rewrites to expect per draft: about a quarter of drafts come back as two questions joined. */
const REWRITES_PER_DRAFT = 0.25;
// Marking asks three checks in one Decisions call; each reads the answer, so ~970 tokens in.
export const MARK_ESTIMATE = creditsFor("gpt-6-luna", 1000, 0);

/**
 * Credits one paper is expected to cost before it starts: per source one writer call, the
 * expected rewrites and two blind tests (a blind answer and a judgement each); a short paper
 * also allows for blind-testing its held drafts if too few questions survive.
 */
export function estimatePaper(sources: { basis: Basis; chars: number }[], window = WINDOW_CHARS): number {
  const per = draftsFor(sources.length);
  const pair = creditsFor("gpt-6-luna", BLIND.inTok, BLIND.outTok) + creditsFor("gpt-6-luna", JUDGE.inTok, JUDGE.outTok);
  const rewrite = creditsFor("claude-haiku-5-5", REWRITE.inTok, REWRITE.outTok);
  let total = 0;
  for (const s of sources) {
    const textTokens = s.basis === "memory" ? 0 : Math.ceil(Math.min(s.chars || window, window) / CHARS_PER_TOKEN);
    total += creditsFor("claude-haiku-5-5", DRAFT_PROMPT_TOKENS + textTokens, DRAFT_OUT_TOKENS[per]);
    if (rewritesFor(sources.length)) total += per * REWRITES_PER_DRAFT * rewrite;
    if (s.basis !== "memory") total += 2 * pair;
  }
  if (per > 2 && sources.some((s) => s.basis !== "memory")) total += MIN_QUESTIONS * pair;
  return total;
}
