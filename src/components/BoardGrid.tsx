import { useEffect, useRef, useState } from "react";
import { isDropped, droppedReason, type Board, type BoardRow, type BoardSource } from "../lib/board.ts";
import { p2, plain, shortDate, thousands } from "../lib/format.ts";
import { sourceMeta } from "../lib/netlify.ts";
import { Glyph } from "./ui.tsx";

export type Filter = "all" | "paper" | "struck" | "dropped";

const keep = (f: Filter) => (r: BoardRow) =>
  f === "all" || (f === "paper" && !!r.onPaper) || (f === "struck" && r.state === "struckBlind") || (f === "dropped" && isDropped(r.state));

/** One card per source, in the same grammar as the twelve months: questions, strikes, kept dots. */
export function BoardGrid({ board, filter = "all", live = false, netlify = false }: { board: Board; filter?: Filter; live?: boolean; netlify?: boolean }) {
  const sources = board.sources.filter((s) => filter === "all" || s.rows.some(keep(filter)));
  return (
    <ol className="bgrid">
      {sources.map((s) => (
        <SourceCard key={s.id} s={s} n={board.sources.indexOf(s) + 1} rows={s.rows.filter(keep(filter))} focus={live && board.focus === s.id} live={live} ready={board.status !== "setting"} netlify={netlify} />
      ))}
    </ol>
  );
}

function SourceCard({ s, n, rows, focus, live, ready, netlify }: { s: BoardSource; n: number; rows: BoardRow[]; focus: boolean; live: boolean; ready: boolean; netlify: boolean }) {
  const meta = netlify ? sourceMeta(s.id) : undefined;
  const bits = [
    s.basis === "url" ? (s.site ?? "link") : s.basis === "memory" ? "Goodreads · title only" : s.origin === "notes" ? "notes" : s.origin === "kindle" ? "Kindle" : s.origin === "readwise" ? "Readwise" : s.origin,
    s.chars > 0 && s.status !== "pending" ? `${thousands(s.chars)} chars` : "",
    meta ? shortDate(meta.date) : "",
  ].filter(Boolean);
  return (
    <li className={`scard ${s.status} ${focus ? "cur" : ""}`}>
      <div className="scard-h mono">
        <span>{String(n).padStart(2, "0")}</span>
        <span className="scard-meta">{bits.join(" · ")}</span>
      </div>
      <h3 className="scard-t">
        {s.url ? (
          <a href={s.url} target="_blank" rel="noopener noreferrer">
            {s.title} <span aria-hidden="true">↗</span>
          </a>
        ) : (
          s.title
        )}
      </h3>
      {s.author && <p className="scard-a">{s.author}</p>}

      {s.status === "pending" && (
        <div className="scard-wait" aria-label="Waiting for the board">
          <span className="mono muted">{live ? "waiting for the board" : "not read"}</span>
          <span className="sk" style={{ width: "92%", height: 12 }} />
          <span className="sk" style={{ width: "70%", height: 12 }} />
        </div>
      )}
      {s.status === "unreadable" && (
        <p className="scard-bad">
          <Glyph kind="dropped" label={false} /> Couldn't read it: {s.reason}. Nothing was asked from it.
        </p>
      )}
      {s.status === "failed" && (
        <p className="scard-bad">
          <Glyph kind="dropped" label={false} /> {s.reason ? s.reason.charAt(0).toUpperCase() + s.reason.slice(1) : "The writer couldn't set questions from it"}.
        </p>
      )}
      {s.status === "read" && rows.length === 0 && live && !ready && (
        <div className="scard-wait">
          <span className="mono muted">claude-haiku-5-5 is drafting</span>
          <span className="sk" style={{ width: "88%", height: 12 }} />
        </div>
      )}
      {rows.length > 0 && (
        <ol className="brows">
          {rows.map((r) => (
            <Row key={r.id} r={r} live={live} ready={ready} />
          ))}
        </ol>
      )}
    </li>
  );
}

function Row({ r, live, ready }: { r: BoardRow; live: boolean; ready: boolean }) {
  if (isDropped(r.state)) {
    return (
      <li className="brow dropped">
        <div className="bv mono">
          <Glyph kind="dropped" label={false} /> dropped before the blind test: {droppedReason(r)}
        </div>
        <p className="bq">{r.question}</p>
      </li>
    );
  }
  if (r.state === "held") {
    return (
      <li className="brow dropped held">
        <div className="bv mono">
          <Glyph kind="unanswered" label={false} /> held in reserve: two from this piece were already enough
        </div>
        <p className="bq">{r.question}</p>
      </li>
    );
  }
  const struck = r.state === "struckBlind";
  const label = `${r.onPaper && r.n ? `${r.kind} · question ${r.n} on the paper` : r.kind}${r.repaired ? " · rewritten as one question" : ""}`;
  return (
    <li className={`brow ${r.state}`}>
      <div className="bk mono">{label}</div>
      <p className="bq">
        <span>{r.question}</span>
      </p>
      {r.state === "drafted" && (
        <p className="bpend mono">
          <span className="pulse" aria-hidden="true" /> gpt-6-luna is answering without the text
        </p>
      )}
      {struck && (
        <>
          {r.blindAnswer && <Typed text={plain(r.blindAnswer)} animate={live} />}
          {r.quote && (
            <blockquote className="bquote">
              <em className="mono">the line it came from</em>“{plain(r.quote)}”
            </blockquote>
          )}
          <div className="bv mono">
            <Glyph kind="struck" label={false} />
            struck · answered without reading · p {p2(r.probability)}
          </div>
        </>
      )}
      {r.state === "accepted" && (
        <div className="bv mono">
          <Glyph kind="kept" label={false} />
          {r.memory
            ? "kept · set from the examiner's knowledge of the book; can't be read-checked"
            : `${ready && !r.onPaper ? "passed the blind test; the paper was already full" : "kept · the blind examiner missed it without reading"}${r.probability !== null ? ` · p ${p2(r.probability)}` : ""}`}
        </div>
      )}
    </li>
  );
}

/** The blind examiner's answer, typed out word by word when it arrives live. */
function Typed({ text, animate }: { text: string; animate: boolean }) {
  const words = text.split(" ");
  const [n, setN] = useState(animate ? 0 : words.length);
  const started = useRef(false);
  useEffect(() => {
    if (!animate || started.current || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setN(words.length);
      return;
    }
    started.current = true;
    const per = Math.min(60, 1100 / words.length);
    let i = 0;
    const t = setInterval(() => {
      i++;
      setN(i);
      if (i >= words.length) clearInterval(t);
    }, per);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <p className="bb">
      <em className="mono">gpt-6-luna, without the text</em>“{words.slice(0, n).join(" ")}
      {n >= words.length ? "”" : ""}
    </p>
  );
}
