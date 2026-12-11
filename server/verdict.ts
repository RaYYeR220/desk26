import type { Verdict } from "./types.ts";

/**
 * The marker answers three yes/no checks about an answer instead of picking a verdict:
 * - `specific`: does it state the specific the question asks for (the key's name, number or mechanism)?
 * - `contradicts`: does it commit to a specific the key contradicts (a different name, number or reason)?
 * - `direction`: leaving names and numbers aside, does it point the same way as the key?
 *
 * One choice question let a confident wrong name through as "partly" (a wrong specific sounds
 * like the right kind of answer). Splitting it lets a wrong specific count against the answer
 * on its own, and the verdict follows from the three probabilities by plain arithmetic:
 *   kept   = specific and not contradicted
 *   partly = specific but also contradicted (hedged, or right plus wrong),
 *            or no specific, nothing wrong, right direction
 *   faded  = a wrong specific, or nothing specific and the wrong direction
 */
export interface Checks {
  specific: number;
  contradicts: number;
  direction: number;
}

/** An answer counts as kept only when the checks make that at least this likely. */
export const KEPT_AT = 0.5;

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
  const verdict: Verdict = probabilities.kept >= KEPT_AT ? "kept" : probabilities.partly >= probabilities.faded ? "partly" : "faded";
  return { verdict, choice, probabilities, confidence: round(ranked[0][1]) };
}
