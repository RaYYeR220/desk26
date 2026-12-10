export interface NoteBlock {
  title: string;
  text: string;
  chars: number;
}

export interface NoteOptions {
  /** Blocks shorter than this can't carry a question worth asking. */
  minChars?: number;
  maxChars?: number;
}

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;

/** First line, cut at a word boundary so it reads as a title. */
export function titleFrom(text: string, max = 60): string {
  const line = text.trim().split("\n")[0].trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : cut.slice(0, max)).trim()}…`;
}

/**
 * Pasted notes become one source per block: split on `#` headings when the text uses
 * them (TIL logs, markdown notes), otherwise on blank lines.
 */
export function splitNotes(input: string, opts: NoteOptions = {}): { blocks: NoteBlock[]; skipped: number } {
  const minChars = opts.minChars ?? 40;
  const maxChars = opts.maxChars ?? Infinity;
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const raw: { title?: string; body: string }[] = [];

  if (lines.some((l) => HEADING.test(l))) {
    let current: { title?: string; lines: string[] } = { lines: [] };
    const flush = () => raw.push({ title: current.title, body: current.lines.join("\n").trim() });
    for (const line of lines) {
      const m = HEADING.exec(line);
      if (m) {
        flush();
        current = { title: m[1].trim(), lines: [] };
      } else current.lines.push(line);
    }
    flush();
  } else {
    for (const part of text.split(/\n\s*\n/)) raw.push({ body: part.trim() });
  }

  const blocks: NoteBlock[] = [];
  let skipped = 0;
  for (const r of raw) {
    if (!r.body && !r.title) continue;
    if (r.body.length < minChars) {
      skipped++;
      continue;
    }
    blocks.push({ title: r.title ?? titleFrom(r.body), text: r.body.slice(0, maxChars), chars: r.body.length });
  }
  return { blocks, skipped };
}

export const parseNotes = (input: string, opts?: NoteOptions) => splitNotes(input, opts).blocks;
