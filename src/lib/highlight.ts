// Finds the part of a quoted line that carries the answer, so the marking card can mark it.
// The answer key is the board's own wording of the fact; the stretch of the quote that shares
// the most of its words (and the fewest others) is the span worth highlighting.

const STOP = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its may more most much no not of on or our so such than that the their them then there these they this those to too up was we were what when where which while who why will with would you your about after also any because before both each just less many only other over same some very".split(
    " ",
  ),
);

const TOKEN = /[\p{L}\p{N}]+(?:[.,'’%-][\p{L}\p{N}]+)*/gu;

function stem(word: string): string {
  let w = word.toLowerCase().replace(/[’']s$/, "").replace(/,/g, "");
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w;
}

export interface Span {
  start: number;
  end: number;
}

/** The character span of `quote` that best matches `key`, or null when nothing really matches. */
export function highlightSpan(quote: string, key: string): Span | null {
  const keyWords = new Set([...key.matchAll(TOKEN)].map((m) => stem(m[0])));
  if (!keyWords.size) return null;
  const tokens = [...quote.matchAll(TOKEN)].map((m) => {
    const w = stem(m[0]);
    const inKey = keyWords.has(w);
    const stop = STOP.has(w);
    const score = inKey ? (stop ? 0.25 : 1) : stop ? -0.15 : -0.45;
    return { start: m.index, end: m.index + m[0].length, score, content: inKey && !stop, inKey, stop };
  });

  // Kadane: the run of tokens with the highest total score.
  let best = { score: 0, from: -1, to: -1 };
  let runScore = 0;
  let runFrom = 0;
  tokens.forEach((t, i) => {
    if (runScore <= 0) {
      runScore = 0;
      runFrom = i;
    }
    runScore += t.score;
    if (runScore > best.score) best = { score: runScore, from: runFrom, to: i };
  });
  if (best.from < 0 || best.score < 1) return null;
  let run = tokens.slice(best.from, best.to + 1);
  if (!run.some((t) => t.content)) return null;
  // A mark ends on a word that matters, and starts on one the key also uses.
  while (run.length > 1 && !run[run.length - 1].content) run = run.slice(0, -1);
  while (run.length > 1 && !run[0].content && !(run[0].inKey && run[0].stop)) run = run.slice(1);
  return { start: run[0].start, end: run[run.length - 1].end };
}

/** Splits a quote into the text before, inside and after its highlight. */
export function splitQuote(quote: string, key: string): [string, string, string] {
  const span = highlightSpan(quote, key);
  if (!span) return [quote, "", ""];
  return [quote.slice(0, span.start), quote.slice(span.start, span.end), quote.slice(span.end)];
}
