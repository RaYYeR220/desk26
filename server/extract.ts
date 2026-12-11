import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { safeFetch, type FetchResult } from "./fetch.ts";
import { decodeEntities } from "./sources/bookmarks.ts";
import { linkTitle } from "./sources/index.ts";

export type ReadResult = { ok: true; title: string; byline?: string; text: string } | { ok: false; reason: string };

/** Below this there isn't enough of the piece to set a fair question from. */
const MIN_CHARS = 400;
const PAYWALL = /subscribe (now )?to (continue|keep) reading|already a subscriber|(article|story) is (only )?for (paid )?subscribers|become a member to read|this post is for paid subscribers|class=["'][^"']*paywall/i;

const BLOCKS = "p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,tr,section,article,figure,figcaption,table,ul,ol,dd,dt,hr";
const CHROME = "script,style,noscript,template,nav,header,footer,aside,form,button,iframe,svg";

type DomNode = { nodeType: number; nodeName: string; textContent: string | null; childNodes: ArrayLike<DomNode> };

/** Source line breaks inside a paragraph are just spaces in HTML (except in <pre>). */
function collapseWhitespace(node: DomNode, inPre = false): void {
  const pre = inPre || node.nodeName === "PRE";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      if (!pre) child.textContent = (child.textContent ?? "").replace(/[ \t\r\n\f]+/g, " ");
    } else collapseWhitespace(child, pre);
  }
}

/** Article HTML to plain text that keeps paragraph breaks. */
export function htmlToText(html: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  collapseWhitespace(document.body as unknown as DomNode);
  for (const br of document.querySelectorAll("br")) br.replaceWith(document.createTextNode("\n"));
  for (const el of document.querySelectorAll(BLOCKS)) el.appendChild(document.createTextNode("\n\n"));
  return (document.body.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((l: string) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Many hand-written pages leave out the optional <html>, <head> and <body> tags, which the
 * DOM we parse with doesn't add back; give it a body so the article finder has a root.
 */
function parseDocument(html: string) {
  const parsed = parseHTML(html).document;
  if (parsed.body && parsed.body.childNodes.length) return parsed;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const inner = html.replace(/<!doctype[^>]*>|<\/?html[^>]*>|<\/?head[^>]*>|<\/?body[^>]*>|<title[^>]*>[\s\S]*?<\/title>/gi, "");
  return parseHTML(`<!doctype html><html><head><title>${title}</title></head><body>${inner}</body></html>`).document;
}

/** When the article finder gives up, the page's main text without its navigation and footer. */
function fallbackText(html: string): string {
  const document = parseDocument(html);
  for (const el of document.querySelectorAll(CHROME)) el.remove();
  const root = document.querySelector("main") ?? document.querySelector("article") ?? document.body;
  return root ? htmlToText(root.innerHTML) : "";
}

const NOT_A_NAME = /about the author|posted|comments?|share|subscribe|follow|minute read|\bread\b|http/i;

export function extractArticle(html: string, url: string): ReadResult {
  const paywalled = PAYWALL.test(html);
  let parsed: { title?: string | null; byline?: string | null; content?: string | null } | null = null;
  try {
    parsed = new Readability(parseDocument(html) as unknown as Document, { charThreshold: 300 }).parse();
  } catch {
    parsed = null;
  }
  let text = parsed?.content ? htmlToText(parsed.content) : "";
  if (text.length < MIN_CHARS && !paywalled) {
    const fallback = fallbackText(html);
    if (fallback.length > text.length) text = fallback;
  }
  if (text.length < MIN_CHARS) {
    return { ok: false, reason: paywalled ? "paywall: only the opening is free" : "not an article: too little readable text" };
  }
  if (paywalled && text.length < 1500) return { ok: false, reason: "paywall: only the opening is free" };
  const pageTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const title = (parsed?.title || decodeEntities(pageTitle)).replace(/\s+/g, " ").trim() || linkTitle(url);
  const rawByline = parsed?.byline?.replace(/\s+/g, " ").replace(/^by\s+/i, "").trim();
  const byline = rawByline && rawByline.length <= 60 && !NOT_A_NAME.test(rawByline) ? rawByline : undefined;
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
