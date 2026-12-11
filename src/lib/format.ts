const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const monthName = (m: number) => MONTHS[m - 1] ?? "";

/** "2026-03-18" -> "Mar 18" (or "Mar 18, 2026" with the year). */
export function shortDate(iso: string | undefined, withYear = false): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const m = monthName(Number(iso.slice(5, 7)));
  const d = Number(iso.slice(8, 10));
  return withYear ? `${m} ${d}, ${iso.slice(0, 4)}` : `${m} ${d}`;
}

/** A timestamp as "Dec 11, 2026". */
export const dayOf = (ms: number) => shortDate(new Date(ms).toISOString(), true);

export const p2 = (p: number | null | undefined) => (p === null || p === undefined ? "" : p.toFixed(2));

/** Credits to two decimals, or three when the amount is small enough that two would read as zero. */
export function credits(c: number): string {
  if (c > 0 && c < 0.01) return c.toFixed(3);
  return c.toFixed(2);
}

export const thousands = (n: number) => n.toLocaleString("en-US");

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "8 min 12 s", "42 s", "1 h 3 min". */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Kept counts 1, partly a half: 4 kept and 3 partly is "5½". */
export function keptScore(counts: { kept: number; partly: number }): string {
  const whole = counts.kept + Math.floor(counts.partly / 2);
  const half = counts.partly % 2 === 1;
  if (!half) return String(whole);
  return whole === 0 ? "½" : `${whole}½`;
}

/**
 * Shortens text to at most `max` characters, always at a word boundary, so a card never ends
 * on half a word. Trailing punctuation before the cut is dropped in favour of the ellipsis.
 */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  const head = (at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:.–-]+$/, "");
  return `${head}…`;
}

/** The title that fits a card's narrow spine: long titles with a colon keep the part before it. */
export function spineTitle(title: string, max = 56): string {
  if (title.length <= max) return title;
  const colon = title.indexOf(":");
  if (colon > 12 && colon <= max) return title.slice(0, colon);
  return clip(title, max);
}

export function siteOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

/** Model-quoted text with markdown emphasis stripped and whitespace settled. */
export const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/\s+/g, " ").trim();
