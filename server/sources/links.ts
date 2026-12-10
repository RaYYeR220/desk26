/** Strips punctuation that ends a sentence rather than the URL, keeping balanced parentheses. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (!last) return url;
    if (".,;:!?'\"]>".includes(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const open = (url.match(/\(/g) ?? []).length;
      const close = (url.match(/\)/g) ?? []).length;
      if (close > open) {
        url = url.slice(0, -1);
        continue;
      }
    }
    return url;
  }
}

/** Newline or space separated URLs. Anything that isn't an http(s) URL is counted, not guessed at. */
export function parseLinks(text: string): { urls: string[]; duplicates: number; ignored: number } {
  const urls: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  let ignored = 0;
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    const at = token.search(/https?:\/\//i);
    if (at < 0) {
      if (/[a-z0-9]\.[a-z]{2,}/i.test(token) || /^[a-z]+:\/\//i.test(token)) ignored++;
      continue;
    }
    const candidate = trimUrl(token.slice(at));
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      ignored++;
      continue;
    }
    const key = url.href;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    urls.push(candidate);
  }
  return { urls, duplicates, ignored };
}
