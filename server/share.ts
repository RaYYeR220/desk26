import type { PaperSource } from "./types.ts";

/** A link's site, e.g. `danluu.com`: what others may see of a link someone read. */
export function siteOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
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
