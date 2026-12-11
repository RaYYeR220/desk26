import { seededRandom } from "../util.ts";

/** How much of one source the board reads when setting questions. */
export const WINDOW_CHARS = 5000;
/** Papers with more sources read a shorter window of each, so a paper stays within its cost. */
export const WINDOW_CHARS_MANY = 3500;
export const windowFor = (sources: number) => (sources > 6 ? WINDOW_CHARS_MANY : WINDOW_CHARS);
const SNAP = 400;

/** Index just after the first sentence or paragraph break at or after `from`, or `from` if none is near. */
function snapForward(text: string, from: number): number {
  const slice = text.slice(from, from + SNAP);
  const m = /(?:[.!?…]["'”’)]?\s+|\n+)(?=\S)/.exec(slice);
  return m ? from + m.index + m[0].length : from;
}

/** Index just after the last sentence end at or before `to`, or `to` if none is near. */
function snapBack(text: string, to: number): number {
  const slice = text.slice(Math.max(0, to - SNAP), to);
  let best = -1;
  for (const m of slice.matchAll(/[.!?…]["'”’)]?(?=\s|$)|\n/g)) best = m.index + m[0].length;
  return best >= 0 ? to - slice.length + best : to;
}

/**
 * The part of a long text the board reads. Not the intro (which a well-read guesser can
 * often reconstruct from the title) but a window from the middle, chosen by `seed` so the
 * same source always gives the same window.
 */
export function windowText(text: string, seed: string, size = WINDOW_CHARS): string {
  const t = text.trim();
  if (t.length <= size) return t;
  const len = t.length;
  const lo = Math.floor(len * 0.15);
  const hi = Math.floor(len * 0.85) - size;
  const rough = hi > lo ? lo + Math.floor(seededRandom(seed)() * (hi - lo)) : Math.floor((len - size) / 2);
  const start = snapForward(t, rough);
  const end = snapBack(t, Math.min(len, start + size));
  return t.slice(start, end > start + size / 2 ? end : start + size).trim();
}
