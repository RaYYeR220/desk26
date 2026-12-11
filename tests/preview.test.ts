import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPreview, defaultSelection, PreviewError } from "../server/sources/index.ts";
import { WINDOW_CHARS, windowText } from "../server/sources/window.ts";
import type { SourceCandidate } from "../server/types.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const longText = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} talks about point ${i} in some detail.`).join(" ");

describe("windowText", () => {
  it("returns short texts whole", () => {
    expect(windowText("short text", "seed")).toBe("short text");
  });

  it("picks a deterministic window from the middle of a long text, on sentence boundaries", () => {
    const a = windowText(longText, "seed-1");
    expect(windowText(longText, "seed-1")).toBe(a);
    expect(a.length).toBeLessThanOrEqual(WINDOW_CHARS);
    expect(a.length).toBeGreaterThan(WINDOW_CHARS - 400);
    expect(a.startsWith("Sentence number")).toBe(true);
    expect(a.endsWith("detail.")).toBe(true);
    const start = longText.indexOf(a);
    expect(start).toBeGreaterThan(longText.length * 0.1);
    expect(start + a.length).toBeLessThan(longText.length * 0.9);
  });

  it("moves the window with the seed", () => {
    const starts = new Set(["a", "b", "c", "d", "e", "f"].map((s) => longText.indexOf(windowText(longText, s))));
    expect(starts.size).toBeGreaterThan(1);
  });
});

describe("defaultSelection", () => {
  const c = (id: string, date?: string, chars = 0): SourceCandidate => ({ id, origin: "notes", basis: "text", title: id, chars, date });
  it("prefers the most recent, then the longest, keeping input order otherwise", () => {
    const picked = defaultSelection([c("old", "2026-01-01", 900), c("new", "2026-11-01", 100), c("undated-long", undefined, 5000), c("undated-short", undefined, 50)], 3);
    expect(picked).toEqual(["new", "old", "undated-long"]);
  });
});

describe("buildPreview", () => {
  it("links: one url source per link, first eight selected", () => {
    const text = Array.from({ length: 12 }, (_, i) => `https://example.com/post-${i}`).join("\n");
    const p = buildPreview("links", text);
    expect(p.sources).toHaveLength(12);
    expect(p.sources[0]).toMatchObject({ basis: "url", url: "https://example.com/post-0", title: "example.com/post-0" });
    expect(p.selected).toHaveLength(8);
    expect(p.notes.join(" ")).toMatch(/12 links/);
  });

  it("kindle: one text source per book, windowed, newest first in the selection", () => {
    const p = buildPreview("kindle", fixture("my-clippings.txt"));
    expect(p.sources.map((s) => s.title)).toContain("Four Thousand Weeks: Time Management for Mortals");
    const weeks = p.sources.find((s) => s.title.startsWith("Four Thousand"))!;
    expect(weeks).toMatchObject({ basis: "text", author: "Oliver Burkeman", items: 3, date: "2026-01-04" });
    expect(weeks.text).toContain("four thousand weeks");
    expect(weeks.text).toContain("My note: this is my inbox exactly");
    expect(p.selected[0]).toBe(p.sources.find((s) => s.title === "L'Étranger")!.id);
    expect(p.notes.join(" ")).toMatch(/other years/);
  });

  it("goodreads: memory sources with an honest label", () => {
    const p = buildPreview("goodreads", fixture("goodreads.csv"));
    expect(p.sources.every((s) => s.basis === "memory" && !s.text)).toBe(true);
    expect(p.notes.join(" ")).toMatch(/can't check you read/);
  });

  it("bookmarks: url sources dated by when they were added", () => {
    const p = buildPreview("bookmarks", fixture("bookmarks.html"));
    expect(p.sources.map((s) => s.url)).toHaveLength(3);
    expect(p.sources[0]).toMatchObject({ basis: "url", date: "2026-11-18" });
  });

  it("readwise and notes produce text sources", () => {
    expect(buildPreview("readwise", fixture("readwise.csv")).sources[0]).toMatchObject({ basis: "text", title: "The Edge of Now", items: 3 });
    const notes = buildPreview("notes", "# One\nA note long enough to be a source of a question about something.\n# Two\nshort");
    expect(notes.sources).toHaveLength(1);
    expect(notes.notes.join(" ")).toMatch(/1 block/);
  });

  it("refuses empty or unrecognised input with a clear message", () => {
    expect(() => buildPreview("links", "nothing here")).toThrow(PreviewError);
    expect(() => buildPreview("kindle", "not a clippings file")).toThrow(/Kindle/);
  });
});
