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

// Token budgets the estimate assumes per call, from the ledger of real papers (avg draft:
// ~1,320 prompt tokens + the text, 350-440 out; blind 81 in / 39 out; judge 300 in), rounded up.
const DRAFT_PROMPT_TOKENS = 1350;
const DRAFT_OUT_TOKENS = 380;
const CHARS_PER_TOKEN = 3.8;
const BLIND = { inTok: 90, outTok: 50 };
const JUDGE = { inTok: 310, outTok: 0 };
// Marking asks three checks in one Decisions call; each reads the answer, so ~970 tokens in.
export const MARK_ESTIMATE = creditsFor("gpt-6-luna", 1000, 0);

/** Credits one paper is expected to cost before it starts (two candidates per source, each read through a window of `window` chars). */
export function estimatePaper(sources: { basis: Basis; chars: number }[], window = WINDOW_CHARS): number {
  let total = 0;
  for (const s of sources) {
    const textTokens = s.basis === "memory" ? 0 : Math.ceil(Math.min(s.chars || window, window) / CHARS_PER_TOKEN);
    total += creditsFor("claude-haiku-5-5", DRAFT_PROMPT_TOKENS + textTokens, DRAFT_OUT_TOKENS);
    if (s.basis !== "memory") total += 2 * (creditsFor("gpt-6-luna", BLIND.inTok, BLIND.outTok) + creditsFor("gpt-6-luna", JUDGE.inTok, JUDGE.outTok));
  }
  return total;
}
