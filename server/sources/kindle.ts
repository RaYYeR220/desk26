import { looseYear, parseLooseDate } from "./dates.ts";

export interface HighlightBook {
  title: string;
  author?: string;
  highlights: string[];
  notes: string[];
  /** Latest date among the kept entries (YYYY-MM-DD). */
  lastDate?: string;
}

export interface KindleResult {
  books: HighlightBook[];
  /** False when no entry had a date we could read: then nothing was filtered out. */
  datesFound: boolean;
  skippedOtherYears: number;
  undated: number;
}

/** The "Added on …" part of a clipping's metadata line, as a date. */
export function parseAddedDate(meta: string): string | null {
  const part = meta.split("|").at(-1) ?? meta;
  return parseLooseDate(part);
}

const NOTE = /\b(note|notiz|nota)\b|メモ|笔记/iu;

export function splitTitleAuthor(line: string): { title: string; author?: string } {
  const m = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(line.trim());
  return m ? { title: m[1].trim(), author: m[2].trim() } : { title: line.trim() };
}

/** Drops exact repeats and highlights contained in a longer one (Kindle keeps both when a selection is widened). */
export function dedupeHighlights(items: string[]): string[] {
  const unique = [...new Set(items)];
  return unique.filter((h, i) => !unique.some((other, j) => j !== i && other.length > h.length && other.includes(h)));
}

/** Kindle `My Clippings.txt`: one source per book whose text is its highlights (and notes) from `year`. */
export function parseKindle(input: string, year: number): KindleResult {
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  type Entry = { title: string; author?: string; content: string; isNote: boolean; date: string | null; year: number | null };
  const entries: Entry[] = [];
  for (const chunk of text.split(/\n?={8,}\n?/)) {
    const lines = chunk.replace(/^﻿/, "").split("\n");
    while (lines.length && !lines[0].trim()) lines.shift();
    if (lines.length < 2) continue;
    const head = splitTitleAuthor(lines[0].replace(/^﻿/, ""));
    const meta = lines[1];
    const content = lines.slice(2).join("\n").trim();
    if (!content) continue; // bookmarks carry no text
    const date = parseAddedDate(meta);
    const metaYear = date ? +date.slice(0, 4) : looseYear(meta.split("|").at(-1) ?? "");
    entries.push({ ...head, content, isNote: NOTE.test(meta.split("|")[0]), date, year: metaYear });
  }

  const datesFound = entries.some((e) => e.year !== null);
  let skippedOtherYears = 0;
  let undated = 0;
  const books = new Map<string, HighlightBook & { rawHighlights: string[] }>();
  for (const e of entries) {
    if (datesFound) {
      if (e.year === null) undated++;
      else if (e.year !== year) {
        skippedOtherYears++;
        continue;
      }
    }
    const key = `${e.title}\u0000${e.author ?? ""}`;
    let book = books.get(key);
    if (!book) {
      book = { title: e.title, author: e.author, highlights: [], notes: [], rawHighlights: [] };
      books.set(key, book);
    }
    if (e.isNote) book.notes.push(e.content);
    else book.rawHighlights.push(e.content);
    if (e.date && (!book.lastDate || e.date > book.lastDate)) book.lastDate = e.date;
  }

  return {
    books: [...books.values()]
      .map(({ rawHighlights, ...b }) => ({ ...b, highlights: dedupeHighlights(rawHighlights), notes: [...new Set(b.notes)] }))
      .filter((b) => b.highlights.length || b.notes.length),
    datesFound,
    skippedOtherYears,
    undated,
  };
}

/** The text the board reads for a highlights book. */
export function bookText(b: Pick<HighlightBook, "highlights" | "notes">): string {
  return [...b.highlights, ...b.notes.map((n) => `My note: ${n}`)].join("\n\n");
}
