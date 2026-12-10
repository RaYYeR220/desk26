import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { safeFetch, type FetchResult } from "./fetch.ts";
import { linkTitle } from "./sources/index.ts";

export type ReadResult = { ok: true; title: string; byline?: string; text: string } | { ok: false; reason: string };

/** Below this there isn't enough of the piece to set a fair question from. */
const MIN_CHARS = 400;
const PAYWALL = /subscribe (now )?to (continue|keep) reading|already a subscriber|(article|story) is (only )?for (paid )?subscribers|become a member to read|this post is for paid subscribers|class=["'][^"']*paywall/i;

const BLOCKS = "p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,tr,section,article,figure,figcaption,table,ul,ol,dd,dt,hr";

/** Article HTML to plain text that keeps paragraph breaks. */
export function htmlToText(html: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const br of document.querySelectorAll("br")) br.replaceWith(document.createTextNode("\n"));
  for (const el of document.querySelectorAll(BLOCKS)) el.appendChild(document.createTextNode("\n\n"));
  return (document.body.textContent ?? "")
    .replace(/ /g, " ")
    .split("\n")
    .map((l: string) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractArticle(html: string, url: string): ReadResult {
  const paywalled = PAYWALL.test(html);
  let parsed: { title?: string | null; byline?: string | null; content?: string | null } | null = null;
  try {
    const { document } = parseHTML(html);
    parsed = new Readability(document as unknown as Document, { charThreshold: 300 }).parse();
  } catch {
    parsed = null;
  }
  const text = parsed?.content ? htmlToText(parsed.content) : "";
  if (text.length < MIN_CHARS) {
    return { ok: false, reason: paywalled ? "paywall: only the opening is free" : "not an article: too little readable text" };
  }
  if (paywalled && text.length < 1500) return { ok: false, reason: "paywall: only the opening is free" };
  const title = (parsed?.title ?? "").replace(/\s+/g, " ").trim() || linkTitle(url);
  const byline = parsed?.byline?.replace(/\s+/g, " ").trim() || undefined;
  return { ok: true, title, byline, text };
}

export type Fetcher = (url: string) => Promise<FetchResult>;

/** Fetches one pasted link and reads the article out of it. */
export async function readLink(url: string, fetcher: Fetcher = (u) => safeFetch(u)): Promise<ReadResult> {
  const res = await fetcher(url);
  if (!res.ok) return { ok: false, reason: res.reason };
  if (res.contentType === "text/plain") {
    const text = res.body.trim();
    return text.length < MIN_CHARS ? { ok: false, reason: "not an article: too little text" } : { ok: true, title: linkTitle(res.url), text };
  }
  if (res.contentType === "text/calendar") return { ok: false, reason: "not an article: that's a calendar" };
  return extractArticle(res.body, res.url);
}
