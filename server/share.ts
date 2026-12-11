import type { PaperEvent, PaperSource } from "./types.ts";

/** A link's site, e.g. `danluu.com`: what others may see of a link someone read. */
export function siteOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

/** Events as stored by older builds carried an unread link's full url; send only its site. */
export function publicEvent(e: PaperEvent): PaperEvent {
  if (e.type !== "source.unreadable" || !("url" in e)) return e;
  const { url, ...rest } = e as Extract<PaperEvent, { type: "source.unreadable" }> & { url?: string };
  const site = siteOf(url);
  return { ...rest, site, title: rest.title.includes("/") ? (site ?? "a link") : rest.title };
}

/**
 * The title others see. A link that was read shows the article's own title; one that wasn't
 * shows only its site, because the path of a pasted link can be private. Bookmark names are
 * the reader's own titles and stay.
 */
export function shareTitle(src: Pick<PaperSource, "basis" | "status" | "origin" | "title" | "url">): string {
  if (src.basis !== "url" || src.status === "read" || src.origin === "bookmarks") return src.title;
  return siteOf(src.url) ?? "a link";
}
