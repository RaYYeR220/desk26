import type { Verdict } from "./types.ts";

/**
 * The marker answers three yes/no checks about an answer instead of picking a verdict:
 * - `specific`: does it state the specific the question asks for (the key's name, number or mechanism)?
 * - `contradicts`: does it commit to a specific the key contradicts (a different name, number or reason)?
 * - `direction`: leaving names and numbers aside, does it point the same way as the key?
 *
 * One choice question let a confident wrong name through as "partly" (a wrong specific sounds
 * like the right kind of answer). Splitting it lets a wrong specific count against the answer on
 * its own. The verdict is a plain rule over the three probabilities:
 *   kept   the specific, surely (0.9+), and nothing contradicting it
 *   faded  a wrong specific (contradicted, 0.75+, without the right one)
 *   partly the right specific hedged with a wrong one, or no specific but the right direction
 *   faded  anything else: no specific and the wrong direction, or nothing at all
 * The kept / partly / faded probabilities shown to the sitter are the same checks combined.
 */
export interface Checks {
  specific: number;
  contradicts: number;
  direction: number;
}

/** How sure the marker must be that the answer states the specific before it counts as kept. */
export const SPECIFIC_AT = 0.9;
/** How sure the marker must be of a contradiction before a wrong specific fades the answer. */
export const WRONG_AT = 0.75;

const clamp = (p: number) => Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
const round = (p: number) => Math.round(p * 100) / 100;

export function fromChecks(raw: Checks): { verdict: Verdict; choice: Verdict; probabilities: Record<Verdict, number>; confidence: number } {
  const s = clamp(raw.specific);
  const c = clamp(raw.contradicts);
  const d = clamp(raw.direction);
  const probabilities = {
    kept: round(s * (1 - c)),
    partly: round(s * c + (1 - s) * (1 - c) * d),
    faded: round((1 - s) * c + (1 - s) * (1 - c) * (1 - d)),
  };
  const ranked = (Object.entries(probabilities) as [Verdict, number][]).sort((a, b) => b[1] - a[1]);
  const choice = ranked[0][0];
  let verdict: Verdict;
  if (s >= SPECIFIC_AT && c < 0.5) verdict = "kept";
  else if (c >= WRONG_AT && s < 0.5) verdict = "faded";
  else if ((s >= 0.5 && c >= 0.5) || d >= 0.5) verdict = "partly";
  else verdict = "faded";
  return { verdict, choice, probabilities, confidence: round(ranked[0][1]) };
}
