export interface Bookmark {
  url: string;
  title: string;
  date: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** ADD_DATE is Unix seconds in every browser export we've seen, but some tools write ms or µs. */
export function addDateToIso(raw: string): string | null {
  let n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n > 1e15) n /= 1e6;
  else if (n > 1e12) n /= 1e3;
  return new Date(n * 1000).toISOString().slice(0, 10);
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1];

/** Netscape `bookmarks.html` (Chrome, Firefox, Safari, Edge exports): web bookmarks added in `year`, newest first. */
export function parseBookmarks(html: string, year: number): { bookmarks: Bookmark[]; total: number; skippedOtherYears: number; skippedNotWeb: number; undated: number } {
  const out: Bookmark[] = [];
  const seen = new Set<string>();
  let total = 0;
  let skippedOtherYears = 0;
  let skippedNotWeb = 0;
  let undated = 0;
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1], "href");
    if (href === undefined) continue;
    total++;
    const url = decodeEntities(href).trim();
    if (!/^https?:\/\//i.test(url)) {
      skippedNotWeb++;
      continue;
    }
    const added = attr(m[1], "add_date");
    const date = added ? addDateToIso(added) : null;
    if (!date) {
      undated++;
      continue;
    }
    if (+date.slice(0, 4) !== year) {
      skippedOtherYears++;
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const title = decodeEntities(m[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    out.push({ url, title: title || url, date });
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { bookmarks: out, total, skippedOtherYears, skippedNotWeb, undated };
}
