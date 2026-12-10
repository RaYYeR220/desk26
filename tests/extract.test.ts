import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractArticle, readLink } from "../server/extract.ts";
import type { FetchResult } from "../server/fetch.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("extractArticle", () => {
  it("pulls title, byline and paragraph text out of a blog post, without the chrome", () => {
    const r = extractArticle(fixture("article.html"), "https://eng.example.com/cache");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.title).toBe("How we cut our cache misses in half");
    expect(r.byline).toMatch(/Dana Ortiz/);
    expect(r.text).toContain("the same page was stored under 1,400 different keys.");
    expect(r.text).toContain("a cache is a bet about the future");
    expect(r.text).not.toMatch(/Careers|All rights reserved|Another post/);
    // paragraphs stay separate so quotes and windows land on real boundaries
    expect(r.text).toMatch(/origin in Frankfurt\.\n\nThe culprit/);
  });

  it("calls out paywalls", () => {
    const r = extractArticle(fixture("paywall.html"), "https://news.example.com/caches");
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/paywall/) });
  });

  it("calls out pages that aren't articles", () => {
    expect(extractArticle(fixture("not-article.html"), "https://example.com/login")).toMatchObject({ ok: false, reason: expect.stringMatching(/not an article/) });
  });
});

describe("readLink", () => {
  const fetcher = (r: FetchResult) => async () => r;
  it("reads html through the fetcher", async () => {
    const r = await readLink("https://eng.example.com/cache", fetcher({ ok: true, url: "https://eng.example.com/cache", status: 200, contentType: "text/html", body: fixture("article.html") }));
    expect(r).toMatchObject({ ok: true, title: "How we cut our cache misses in half" });
  });
  it("uses plain text as is", async () => {
    const body = "Plain notes file. ".repeat(60);
    const r = await readLink("https://example.com/notes.txt", fetcher({ ok: true, url: "https://example.com/notes.txt", status: 200, contentType: "text/plain", body }));
    expect(r).toMatchObject({ ok: true, title: "example.com/notes.txt", text: body.trim() });
  });
  it("passes fetch failures through as reasons", async () => {
    expect(await readLink("https://x.example.com", fetcher({ ok: false, status: 403, reason: "the site refused to share it (403)" }))).toEqual({
      ok: false,
      reason: "the site refused to share it (403)",
    });
  });
});
