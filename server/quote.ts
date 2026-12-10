/** Folds the typographic differences a faithful copy can pick up: case, curly quotes, dashes, spacing. */
export function normalise(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[​-‍⁠﻿­]/g, "")
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

/** A quote shorter than this proves nothing about having read the piece. */
const MIN_QUOTE = 16;

/**
 * The deterministic half of the board: a question only stands if its supporting quote is
 * really in the text. Paraphrases, stitched fragments ("a ... b") and invented lines fail.
 */
export function quoteFound(quote: string, text: string): boolean {
  const q = normalise(quote)
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .replace(/^[.,;:]+|[.,;:]+$/g, "")
    .trim();
  if (q.length < MIN_QUOTE) return false;
  return normalise(text).includes(q);
}
