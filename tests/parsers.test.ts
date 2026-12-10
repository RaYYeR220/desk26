import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBookmarks } from "../server/sources/bookmarks.ts";
import { parseCsv } from "../server/sources/csv.ts";
import { parseGoodreads } from "../server/sources/goodreads.ts";
import { parseAddedDate, parseKindle } from "../server/sources/kindle.ts";
import { parseLinks } from "../server/sources/links.ts";
import { parseNotes } from "../server/sources/notes.ts";
import { parseReadwise } from "../server/sources/readwise.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("csv", () => {
  it("handles quoted commas, escaped quotes, newlines inside fields and CRLF", () => {
    const rows = parseCsv('a,b,c\r\n"x, y","he said ""hi""","line1\nline2"\r\n1,,3\r\n');
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["x, y", 'he said "hi"', "line1\nline2"],
      ["1", "", "3"],
    ]);
  });

  it("strips a BOM and ignores a trailing blank line", () => {
    expect(parseCsv("﻿h1,h2\n1,2\n\n")).toEqual([
      ["h1", "h2"],
      ["1", "2"],
    ]);
  });
});

describe("links", () => {
  it("pulls http(s) URLs out of newline or space separated text, trims punctuation and dedupes", () => {
    const r = parseLinks(
      "https://a.example.com/one\nhttps://b.example.com/two, https://a.example.com/one\n(see https://c.example.com/three). not-a-link ftp://x.example.com/f www.nope.example",
    );
    expect(r.urls).toEqual(["https://a.example.com/one", "https://b.example.com/two", "https://c.example.com/three"]);
    expect(r.duplicates).toBe(1);
    // ftp:// and a bare www. host look like links but aren't fetchable; plain words aren't counted at all
    expect(r.ignored).toBe(2);
  });

  it("keeps balanced parentheses inside a URL", () => {
    expect(parseLinks("https://en.wikipedia.org/wiki/Dune_(novel)").urls).toEqual(["https://en.wikipedia.org/wiki/Dune_(novel)"]);
  });
});

describe("notes", () => {
  it("splits on # headings when the text has them", () => {
    const blocks = parseNotes(
      "# TIL: Postgres\nVACUUM doesn't return space to the OS unless it is VACUUM FULL, which takes an exclusive lock.\n\nMore detail here.\n\n## Rust lifetimes\nA lifetime annotation never changes how long a value lives; it only describes relationships.",
    );
    expect(blocks.map((b) => b.title)).toEqual(["TIL: Postgres", "Rust lifetimes"]);
    expect(blocks[0].text).toContain("More detail here.");
    expect(blocks[1].text.startsWith("A lifetime annotation")).toBe(true);
  });

  it("splits on blank lines otherwise and titles each block by its first line", () => {
    const text = [
      "Bloom filters can say 'definitely not' or 'maybe', never 'definitely yes'. Sizing them is all about the false positive rate you accept.",
      "",
      "",
      "The Lindy effect: the longer a non-perishable thing has lasted, the longer it is likely to last. Applies to books, ideas and technologies.",
      "",
      "too short",
    ].join("\n");
    const blocks = parseNotes(text);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].title).toBe("Bloom filters can say 'definitely not' or 'maybe', never…");
    expect(parseNotes(text, { minChars: 5 })).toHaveLength(3);
  });

  it("caps each block", () => {
    const long = "word ".repeat(5000);
    const [b] = parseNotes(long, { maxChars: 100 });
    expect(b.chars).toBe(long.trim().length);
    expect(b.text.length).toBeLessThanOrEqual(100);
  });
});

describe("kindle", () => {
  it("parses added-on dates in several locales", () => {
    expect(parseAddedDate("- Your Highlight on page 14 | Location 201-203 | Added on Sunday, January 4, 2026 8:12:55 AM")).toBe("2026-01-04");
    expect(parseAddedDate("- Your Highlight at location 3021-3023 | Added on Tuesday, 3 March 2026 22:15:09")).toBe("2026-03-03");
    expect(parseAddedDate("- Ihre Markierung auf Seite 88 | Position 1301-1303 | Hinzugefügt am Samstag, 14. Februar 2026 21:03:44")).toBe("2026-02-14");
    expect(parseAddedDate("- Votre surlignement sur la page 9 | emplacement 120-121 | Ajouté le mercredi 7 octobre 2026 19:20:31")).toBe("2026-10-07");
    expect(parseAddedDate("- La tua evidenziazione | Aggiunto in data lunedì 9 marzo 2026 10:00:00")).toBe("2026-03-09");
    expect(parseAddedDate("- Tu subrayado en la posición 10-12 | Añadido el lunes, 9 de marzo de 2026 10:00:00")).toBe("2026-03-09");
    expect(parseAddedDate("- 位置No. 120-121のハイライト |作成日: 2026年3月9日月曜日 10:00:00")).toBe("2026-03-09");
    expect(parseAddedDate("- Your Highlight on Location 5 | Added on some day we can't read")).toBeNull();
  });

  it("groups 2026 highlights and notes by book, skips bookmarks, duplicates and other years", () => {
    const r = parseKindle(fixture("my-clippings.txt"), 2026);
    expect(r.datesFound).toBe(true);
    expect(r.skippedOtherYears).toBe(1);
    const titles = r.books.map((b) => b.title);
    expect(titles).toEqual(["Four Thousand Weeks: Time Management for Mortals", "The Overstory", "Der Zauberberg", "L'Étranger"]);
    const weeks = r.books[0];
    expect(weeks.author).toBe("Oliver Burkeman");
    expect(weeks.highlights).toHaveLength(2);
    expect(weeks.notes).toEqual(["this is my inbox exactly"]);
    expect(weeks.lastDate).toBe("2026-01-04");
    expect(r.books[1].author).toBe("Powers, Richard");
    expect(r.books.find((b) => b.title === "L'Étranger")?.lastDate).toBe("2026-10-07");
  });

  it("keeps everything and says so when no date can be read", () => {
    const text = "Some Book (Some Author)\r\n- Your Highlight | Location 1-2\r\n\r\nA highlight without any date on its line.\r\n==========\r\n";
    const r = parseKindle(text, 2026);
    expect(r.datesFound).toBe(false);
    expect(r.books).toHaveLength(1);
    expect(r.books[0].highlights).toEqual(["A highlight without any date on its line."]);
  });

  it("drops a highlight that is contained in a longer one from the same book (edited selections)", () => {
    const entry = (t: string) => `Book (Author)\n- Your Highlight on Location 10 | Added on Monday, March 2, 2026 1:00:00 PM\n\n${t}\n==========\n`;
    const r = parseKindle(entry("Short version of the line.") + entry("A longer, Short version of the line. With more."), 2026);
    expect(r.books[0].highlights).toEqual(["A longer, Short version of the line. With more."]);
  });
});

describe("bookmarks", () => {
  it("keeps http(s) bookmarks added in 2026, decodes entities, dedupes, handles ms timestamps", () => {
    const r = parseBookmarks(fixture("bookmarks.html"), 2026);
    expect(r.bookmarks.map((b) => b.url)).toEqual([
      "https://www.example.net/a-very-recent-piece",
      "https://blog.example.org/2026/03/caching",
      "https://example.com/essays/slow-software?utm_source=x&ref=home",
    ]);
    expect(r.bookmarks[2].title).toBe("Slow software & the long now");
    expect(r.bookmarks[1].date).toBe("2026-03-05");
    expect(r.skippedOtherYears).toBe(2);
    expect(r.total).toBe(7);
  });
});

describe("readwise", () => {
  it("groups 2026 highlights by book, keeps notes, keeps undated rows and counts what it filtered", () => {
    const r = parseReadwise(fixture("readwise.csv"), 2026);
    expect(r.books.map((b) => b.title)).toEqual(["The Edge of Now", "How We Cut Cache Misses in Half", "Undated Article"]);
    const edge = r.books[0];
    expect(edge.author).toBe("Mira Castell");
    expect(edge.highlights).toHaveLength(2);
    expect(edge.highlights[1]).toContain("taping to a monitor");
    expect(edge.notes).toEqual(['so true, "perfectly" is the key word']);
    expect(edge.lastDate).toBe("2026-02-12");
    expect(r.skippedOtherYears).toBe(1);
    expect(r.undated).toBe(1);
  });

  it("rejects a CSV without a Highlight column", () => {
    expect(() => parseReadwise("a,b\n1,2\n", 2026)).toThrow(/Highlight/);
  });
});

describe("goodreads", () => {
  it("keeps books on the read shelf with a 2026 read date", () => {
    const r = parseGoodreads(fixture("goodreads.csv"), 2026);
    expect(r.books).toEqual([
      { title: "Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones", author: "James Clear", date: "2026-03-14" },
      { title: "The Old Man and the Sea", author: "Ernest Hemingway", date: "2026-07-01" },
    ]);
    expect(r.readWithoutDate).toBe(1);
    expect(r.skippedOtherYears).toBe(1);
  });

  it("rejects a CSV that isn't a Goodreads export", () => {
    expect(() => parseGoodreads("Title,Author\nA,B\n", 2026)).toThrow(/Goodreads/);
  });
});
