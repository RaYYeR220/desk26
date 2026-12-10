import { csvRecords } from "./csv.ts";
import { parseLooseDate } from "./dates.ts";
import { dedupeHighlights, type HighlightBook } from "./kindle.ts";

const pick = (header: string[], ...names: string[]) => header.find((h) => names.includes(h.toLowerCase()));

/** Readwise CSV export: one source per book or article whose text is its highlights from `year`. */
export function parseReadwise(input: string, year: number): { books: HighlightBook[]; skippedOtherYears: number; undated: number } {
  const { header, records } = csvRecords(input);
  const hl = pick(header, "highlight", "text");
  if (!hl) throw new Error("This doesn't look like a Readwise export: there's no Highlight column.");
  const titleCol = pick(header, "book title", "title", "document title");
  const authorCol = pick(header, "book author", "author");
  const noteCol = pick(header, "note");
  const dateCol = pick(header, "highlighted at", "created at", "date");

  const books = new Map<string, HighlightBook & { raw: string[] }>();
  let skippedOtherYears = 0;
  let undated = 0;
  for (const r of records) {
    const text = r[hl];
    if (!text) continue;
    const date = dateCol && r[dateCol] ? parseLooseDate(r[dateCol]) : null;
    if (date && +date.slice(0, 4) !== year) {
      skippedOtherYears++;
      continue;
    }
    if (!date) undated++;
    const title = (titleCol && r[titleCol]) || "Untitled";
    const author = (authorCol && r[authorCol]) || undefined;
    const key = `${title}\u0000${author ?? ""}`;
    let book = books.get(key);
    if (!book) {
      book = { title, author, highlights: [], notes: [], raw: [] };
      books.set(key, book);
    }
    book.raw.push(text);
    const note = noteCol ? r[noteCol] : "";
    if (note) book.notes.push(note);
    if (date && (!book.lastDate || date > book.lastDate)) book.lastDate = date;
  }
  return {
    books: [...books.values()].map(({ raw, ...b }) => ({ ...b, highlights: dedupeHighlights(raw) })),
    skippedOtherYears,
    undated,
  };
}
