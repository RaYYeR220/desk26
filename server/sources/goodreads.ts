import { csvRecords } from "./csv.ts";
import { parseLooseDate } from "./dates.ts";

export interface ReadBook {
  title: string;
  author: string;
  date: string;
}

/**
 * Goodreads library export: books on the "read" shelf with a read date in `year`.
 * There's no text to read, so these become memory sources.
 */
export function parseGoodreads(input: string, year: number): { books: ReadBook[]; readWithoutDate: number; skippedOtherYears: number } {
  const { header, records } = csvRecords(input);
  if (!header.includes("Title") || !header.includes("Date Read") || !header.includes("Exclusive Shelf")) {
    throw new Error("This doesn't look like a Goodreads library export (it needs Title, Date Read and Exclusive Shelf columns).");
  }
  const books: ReadBook[] = [];
  let readWithoutDate = 0;
  let skippedOtherYears = 0;
  for (const r of records) {
    if (r["Exclusive Shelf"] !== "read" || !r.Title) continue;
    const date = r["Date Read"] ? parseLooseDate(r["Date Read"]) : null;
    if (!date) {
      readWithoutDate++;
      continue;
    }
    if (+date.slice(0, 4) !== year) {
      skippedOtherYears++;
      continue;
    }
    books.push({ title: r.Title, author: r.Author ?? "", date });
  }
  return { books, readWithoutDate, skippedOtherYears };
}
