import type { Origin, Preview, SourceCandidate } from "../types.ts";
import { shortHash } from "../util.ts";
import { parseBookmarks } from "./bookmarks.ts";
import { parseGoodreads } from "./goodreads.ts";
import { bookText, parseKindle, type HighlightBook } from "./kindle.ts";
import { parseLinks } from "./links.ts";
import { splitNotes } from "./notes.ts";
import { parseReadwise } from "./readwise.ts";
import { windowText } from "./window.ts";

export const YEAR = 2026;
/** Most sources one paper reads. */
export const MAX_SOURCES = 8;
/** Most candidates a preview lists to pick from. */
export const MAX_CANDIDATES = 60;

export const MEMORY_NOTE = "Set from the examiner's knowledge of the book; Desk 26 can't check you read it.";

export class PreviewError extends Error {}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function linkTitle(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`.slice(0, 90);
  } catch {
    return url.slice(0, 90);
  }
}

/** Default pick when there are more sources than fit: most recent first, then longest, otherwise as given. */
export function defaultSelection(sources: SourceCandidate[], max = MAX_SOURCES): string[] {
  return sources
    .map((s, i) => ({ s, i }))
    .sort((a, b) => {
      const da = a.s.date ?? "";
      const db = b.s.date ?? "";
      if (da !== db) return da < db ? 1 : -1;
      if (a.s.chars !== b.s.chars) return b.s.chars - a.s.chars;
      return a.i - b.i;
    })
    .slice(0, max)
    .map(({ s }) => s.id);
}

const idFor = (origin: Origin, i: number, ...parts: (string | undefined)[]) => `${origin}-${shortHash([i, ...parts].join("\u0000"))}`;

function highlightSources(origin: Origin, books: HighlightBook[]): SourceCandidate[] {
  return books.map((b, i) => {
    const full = bookText(b);
    const id = idFor(origin, i, b.title, b.author);
    return {
      id,
      origin,
      basis: "text",
      title: b.title,
      author: b.author,
      text: windowText(full, id),
      chars: full.length,
      date: b.lastDate,
      items: b.highlights.length + b.notes.length,
    };
  });
}

function capped(sources: SourceCandidate[], notes: string[], what: string): SourceCandidate[] {
  if (sources.length <= MAX_CANDIDATES) return sources;
  notes.push(`Listing the ${MAX_CANDIDATES} most recent of ${sources.length} ${what}.`);
  const keep = new Set(defaultSelection(sources, MAX_CANDIDATES));
  return sources.filter((s) => keep.has(s.id));
}

/** Turns one paste or upload into the list of sources a paper could be set from. No network, no AI. */
export function buildPreview(origin: Origin, content: string, year = YEAR): Preview {
  const notes: string[] = [];
  let sources: SourceCandidate[] = [];

  switch (origin) {
    case "links": {
      const r = parseLinks(content);
      sources = r.urls.map((url, i) => ({ id: idFor(origin, i, url), origin, basis: "url", title: linkTitle(url), url, chars: 0 }));
      notes.push(`Found ${plural(r.urls.length, "link")}.`);
      if (r.duplicates) notes.push(`Skipped ${plural(r.duplicates, "repeat")}.`);
      if (r.ignored) notes.push(`Ignored ${plural(r.ignored, "item")} that aren't http(s) links.`);
      break;
    }
    case "notes": {
      const r = splitNotes(content);
      sources = r.blocks.map((b, i) => {
        const id = idFor(origin, i, b.title, b.text.slice(0, 200));
        return { id, origin, basis: "text", title: b.title, text: windowText(b.text, id), chars: b.chars };
      });
      notes.push(`Split into ${plural(sources.length, "block")}.`);
      if (r.skipped) notes.push(`Left out ${plural(r.skipped, "block")} under 40 characters (too short to ask about).`);
      break;
    }
    case "kindle": {
      if (!/={8,}/.test(content)) throw new PreviewError("This doesn't look like a Kindle My Clippings.txt file.");
      const r = parseKindle(content, year);
      sources = highlightSources(origin, r.books);
      const kept = r.books.reduce((n, b) => n + b.highlights.length + b.notes.length, 0);
      notes.push(`Kept ${plural(kept, "highlight or note", "highlights and notes")} from ${plural(r.books.length, "book")}.`);
      if (!r.datesFound) notes.push(`No dates could be read in this file, so everything is kept, not just ${year}.`);
      if (r.skippedOtherYears) notes.push(`Skipped ${plural(r.skippedOtherYears, "highlight")} from other years.`);
      if (r.datesFound && r.undated) notes.push(`Kept ${plural(r.undated, "entry", "entries")} whose date couldn't be read.`);
      break;
    }
    case "readwise": {
      let r: ReturnType<typeof parseReadwise>;
      try {
        r = parseReadwise(content, year);
      } catch (e) {
        throw new PreviewError((e as Error).message);
      }
      sources = highlightSources(origin, r.books);
      notes.push(`Found ${plural(r.books.length, "book or article", "books and articles")} with highlights.`);
      if (r.skippedOtherYears) notes.push(`Skipped ${plural(r.skippedOtherYears, "highlight")} from other years.`);
      if (r.undated) notes.push(`Kept ${plural(r.undated, "highlight")} without a date.`);
      break;
    }
    case "goodreads": {
      let r: ReturnType<typeof parseGoodreads>;
      try {
        r = parseGoodreads(content, year);
      } catch (e) {
        throw new PreviewError((e as Error).message);
      }
      sources = r.books.map((b, i) => ({
        id: idFor(origin, i, b.title, b.author),
        origin,
        basis: "memory",
        title: b.title,
        author: b.author || undefined,
        chars: 0,
        date: b.date,
      }));
      notes.push(`Found ${plural(r.books.length, "book")} read in ${year}.`, `Goodreads only has titles. ${MEMORY_NOTE}`);
      if (r.readWithoutDate) notes.push(`Left out ${plural(r.readWithoutDate, "read book")} with no read date.`);
      break;
    }
    case "bookmarks": {
      const r = parseBookmarks(content, year);
      if (!r.total) throw new PreviewError("This doesn't look like a bookmarks.html export.");
      sources = r.bookmarks.map((b, i) => ({ id: idFor(origin, i, b.url), origin, basis: "url", title: b.title, url: b.url, chars: 0, date: b.date }));
      notes.push(`Found ${plural(sources.length, "web bookmark")} added in ${year}.`);
      if (r.skippedOtherYears) notes.push(`Skipped ${plural(r.skippedOtherYears, "bookmark")} from other years.`);
      if (r.undated) notes.push(`Skipped ${plural(r.undated, "bookmark")} without a date.`);
      break;
    }
  }

  if (!sources.length) throw new PreviewError(`Nothing from ${year} to set a paper from in that ${origin === "links" ? "text" : "file"}.`);
  sources = capped(sources, notes, origin === "bookmarks" ? "bookmarks" : "sources");
  const selected = defaultSelection(sources);
  if (sources.length > MAX_SOURCES) {
    const which = sources.some((s) => s.date) ? "most recent" : origin === "notes" ? "longest" : "first";
    notes.push(`A paper reads up to ${MAX_SOURCES}; the ${MAX_SOURCES} ${which} are picked. Change the pick if you like.`);
  }
  return { origin, sources, selected, notes };
}
