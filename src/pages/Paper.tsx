import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type PaperEvent, type PublicPaper } from "../api.ts";
import { BoardGrid, type Filter } from "../components/BoardGrid.tsx";
import { ClassPanel, useClass } from "../components/ClassStats.tsx";
import { CopyLink, Link, ModelBadges, useTitle } from "../components/ui.tsx";
import { applyEvent, boardFromPaper, emptyBoard, paceFor, type Board } from "../lib/board.ts";
import { credits, dayOf, plural, shortDate } from "../lib/format.ts";
import { isNetlify, NETLIFY, nothingKept, snapshot, sourceMeta } from "../lib/netlify.ts";
import { startSitting } from "../lib/sit.ts";
import { NotFound } from "./NotFound.tsx";
import "../styles/paper.css";

const EVENT_TYPES: PaperEvent["type"][] = [
  "paper.started",
  "source.read",
  "source.unreadable",
  "source.failed",
  "question.drafted",
  "question.rejectedShape",
  "question.repaired",
  "question.held",
  "question.quoteMissing",
  "question.struckBlind",
  "question.accepted",
  "question.dropped",
  "paper.ready",
  "paper.failed",
];

type Load = { kind: "loading" } | { kind: "missing" } | { kind: "error"; message: string } | { kind: "ok"; paper: PublicPaper };

/** A line for screen readers as each event lands. */
function say(e: PaperEvent, b: Board): string {
  const t = (id: string) => b.sources.find((s) => s.id === id)?.title ?? "a source";
  switch (e.type) {
    case "source.read":
      return `Read ${e.title}.`;
    case "source.unreadable":
      return `Couldn't read ${e.title}: ${e.reason}.`;
    case "source.failed":
      return `${t(e.sourceId)}: ${e.reason}.`;
    case "question.drafted":
      return `Drafted from ${t(e.sourceId)}: ${e.question}`;
    case "question.struckBlind":
      return `Struck: a model answered it without reading, p ${e.probability.toFixed(2)}.`;
    case "question.accepted":
      return "Kept: the blind examiner missed it.";
    case "question.rejectedShape":
      return "Dropped: it asked two things at once.";
    case "question.repaired":
      return `Rewrote a two-part question as one: ${e.question}`;
    case "question.held":
      return "Held one in reserve.";
    case "question.quoteMissing":
      return "Dropped: its line isn't in the piece.";
    case "question.dropped":
      return `Dropped: ${e.reason}.`;
    case "paper.ready":
      return `The paper is ready: ${e.stats.selected} questions.`;
    case "paper.failed":
      return `The paper couldn't be set: ${e.reason}`;
    default:
      return "";
  }
}

export default function PaperPage({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>(() => (id === NETLIFY ? { kind: "ok", paper: snapshot.paper } : { kind: "loading" }));
  const [board, setBoard] = useState<Board | null>(() => (id === NETLIFY ? boardFromPaper(snapshot.paper) : null));
  const [watching, setWatching] = useState<false | "live" | "replay">(false);
  const [feed, setFeed] = useState<"live" | "reconnecting" | "closed">("closed");
  const [announce, setAnnounce] = useState("");
  const [filter, setFilter] = useState<Filter>(() => (location.hash === "#struck" ? "struck" : "all"));
  const [classTick, setClassTick] = useState(0);
  const queue = useRef<PaperEvent[]>([]);
  const skip = useRef(false);
  const paper = load.kind === "ok" ? load.paper : null;
  const netlify = isNetlify(paper) || id === NETLIFY;
  const cls = useClass(paper?.status === "ready" ? id : undefined, classTick);

  useTitle(paper ? `${netlify ? "Netlify's 2026 exam" : paper.title} · Desk 26` : "A paper · Desk 26");

  const refresh = useCallback(async () => {
    try {
      const p = await api.paper(id);
      setLoad({ kind: "ok", paper: p });
      return p;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 404) setLoad({ kind: "missing" });
      else setLoad((l) => (l.kind === "ok" ? l : { kind: "error", message: err.message }));
      return null;
    }
  }, [id]);

  useEffect(() => {
    refresh().then((p) => {
      if (!p) return;
      if (p.status === "setting") setWatching("live");
      else setBoard(boardFromPaper(p));
    });
  }, [refresh]);

  // Watch the board: events arrive on the stream (all of them again after a reload) and are
  // played back at a pace a person can follow, quicker when there is a backlog.
  useEffect(() => {
    if (!watching || !paper) return;
    const start = emptyBoard(paper);
    setBoard(start);
    queue.current = [];
    skip.current = false;
    let current = start;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;

    const pump = () => {
      if (stopped) return;
      const e = queue.current.shift();
      if (!e) {
        timer = setTimeout(pump, 120);
        return;
      }
      current = applyEvent(current, e);
      setBoard(current);
      const line = say(e, current);
      if (line && !skip.current) setAnnounce(line);
      if (e.type === "paper.ready" || e.type === "paper.failed") {
        ended = true;
        refresh().then((p) => {
          if (p && p.status !== "setting") {
            setBoard(boardFromPaper(p));
            setClassTick((n) => n + 1);
          }
          setWatching(false);
        });
        return;
      }
      timer = setTimeout(pump, skip.current ? 0 : paceFor(e, watching === "replay" ? 0 : queue.current.length));
    };

    const es = new EventSource(`/api/papers/${encodeURIComponent(id)}/events`);
    setFeed("live");
    const seen = new Set<number>();
    for (const t of EVENT_TYPES) {
      es.addEventListener(t, (m) => {
        const e = JSON.parse((m as MessageEvent).data) as PaperEvent;
        if (seen.has(e.seq)) return;
        seen.add(e.seq);
        queue.current.push(e);
        if (t === "paper.ready" || t === "paper.failed") {
          es.close();
          setFeed("closed");
        }
      });
    }
    es.onopen = () => setFeed("live");
    es.onerror = () => {
      if (ended || es.readyState === EventSource.CLOSED) return;
      setFeed("reconnecting");
    };
    pump();
    return () => {
      stopped = true;
      clearTimeout(timer);
      es.close();
    };
    // the paper object changes as it loads; the stream belongs to the id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, id]);

  if (load.kind === "missing") return <NotFound title="There's no paper here." detail="The link may be cut short, or this paper was never set. Netlify's 2026 exam is always open." />;
  if (load.kind === "error")
    return (
      <div className="wrap page-head">
        <p className="eyebrow">A paper</p>
        <h1 className="display">The desk didn't answer.</h1>
        <p className="lede">{load.message}</p>
        <div className="ctas left" style={{ marginTop: 28 }}>
          <button type="button" className="btn btn-p" onClick={() => refresh()}>
            Try again
          </button>
          <Link className="btn btn-s" href={`/p/${NETLIFY}`}>
            Netlify's 2026 exam <span className="arrow">→</span>
          </Link>
        </div>
      </div>
    );
  if (!paper || !board) return <PaperSkeleton />;

  const setting = paper.status === "setting";
  const playing = watching !== false;
  const failed = paper.status === "failed";
  const ready = paper.status === "ready";
  const st = paper.stats;
  const shareUrl = `${location.origin}/p/${paper.alias ?? paper.id}`;
  const empty = netlify && ready ? nothingKept(paper) : null;
  const counts = board.counts;
  const filters: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: "Everything drafted", n: counts.drafted },
    { key: "paper", label: "On the paper", n: board.sources.flatMap((s) => s.rows).filter((r) => r.onPaper).length },
    { key: "struck", label: "Struck", n: counts.struck },
    { key: "dropped", label: "Dropped", n: counts.dropped },
  ];

  return (
    <div className="wrap paperp">
      <header className="page-head paper-head">
        {netlify ? (
          <>
            <p className="eyebrow">
              <span className="dot" /> The judges' paper
            </p>
            <h1 className="display">Netlify's 2026 exam</h1>
            <p className="lede">
              Set by the board from {paper.sources.length} of Netlify's own 2026 posts, picked from the {snapshot.year.total} pieces Netlify published on its blog and changelog this
              year. A model from another provider tried every question without reading; what it could answer was struck. {st.selected} questions are left.
            </p>
          </>
        ) : (
          <>
            <p className="eyebrow">
              {setting ? (
                <>
                  <span className="dot live" /> The board is setting this paper
                </>
              ) : failed ? (
                "A paper the board couldn't finish"
              ) : (
                `A paper · set ${paper.finishedAt ? dayOf(paper.finishedAt) : ""}`
              )}
            </p>
            <h1 className="display">{paper.title}</h1>
            <p className="lede">
              {setting
                ? `Reading ${plural(paper.sources.length, "piece")}. Each one gets two drafted questions; every question goes to a model that never saw the text, and anything it can answer is struck.`
                : failed
                  ? (paper.failure ?? "The board stopped before it finished.")
                  : `${plural(st.selected, "question")} from ${plural(st.read, "piece")}, about ${Math.max(3, Math.round(st.selected * 1.2))} minutes, no timer. Answers are marked as you go.`}
            </p>
          </>
        )}
        {ready && <SitBox paperId={paper.alias ?? paper.id} shareUrl={shareUrl} />}
        {failed && (
          <div className="notice fail-n">
            <div>
              {paper.failure ?? "The board stopped before it finished."} The credits it spent are on the ledger: {credits(st.credits)}.
              <div className="act">
                <Link className="link" href="/new">
                  Set another paper
                </Link>
                <Link className="link" href={`/p/${NETLIFY}`}>
                  Sit Netlify's 2026 exam
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      <section className="pstats" aria-label="What the board did">
        <div className="figs">
          <div className="fig">
            <b>
              {counts.read}
              <small>/{board.sources.length}</small>
            </b>
            <span>read</span>
          </div>
          <div className="fig">
            <b>{counts.drafted}</b>
            <span>drafted</span>
          </div>
          <div className="fig">
            <b>{counts.dropped}</b>
            <span>dropped</span>
          </div>
          <div className="fig on">
            <b>{counts.struck}</b>
            <span>
              <span className="g struck" aria-hidden="true" /> struck
            </span>
          </div>
          <div className="fig">
            <b>{ready ? st.selected : counts.kept}</b>
            <span>
              <span className="g kept" aria-hidden="true" /> {ready ? "on the paper" : "kept"}
            </span>
          </div>
          <div className="fig cr">
            <b>{credits(setting ? board.estimate : st.credits)}</b>
            <span>{setting ? "credits held" : "credits spent"}</span>
          </div>
        </div>
        <ModelBadges marking={!setting} />
        {playing && (
          <p className="feed mono" role="status">
            {feed === "reconnecting"
              ? "The live feed dropped; reconnecting, and the board keeps working meanwhile."
              : watching === "replay"
                ? "Replaying the board's real events at the pace they can be read"
                : "Live from the board · reload any time, it replays"}
          </p>
        )}
      </section>

      {empty && (
        <p className="pnote">
          Every question drafted from {empty.titles.map((t) => `“${t}”`).join(" and ")} was struck or dropped: {empty.struck} a model answered without reading
          {empty.dropped.length ? `, ${empty.dropped.length} ${empty.dropped[0]}` : ""}.
        </p>
      )}

      <section className="board-sec" id="struck" aria-labelledby="board-h">
        <div className="board-h">
          <h2 className="h3" id="board-h">
            {setting ? "The board at work" : netlify ? "The eight pieces, and what the board did with each" : "How the board set it"}
          </h2>
          {!playing && (
            <div className="filters" role="group" aria-label="Show">
              {filters.map((f) => (
                <button key={f.key} type="button" className={filter === f.key ? "on" : ""} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)} disabled={f.n === 0 && f.key !== "all"}>
                  {f.label} <span className="mono">{f.n}</span>
                </button>
              ))}
            </div>
          )}
          {playing ? (
            <button type="button" className="textbtn" onClick={() => (skip.current = true)}>
              Skip to the end
            </button>
          ) : (
            ready && (
              <button type="button" className="textbtn" onClick={() => setWatching("replay")}>
                Replay the board
              </button>
            )
          )}
        </div>
        {netlify && !playing && <p className="muted small-note">These are Netlify's public posts, so their links and the lines behind struck questions are shown. Questions on the paper never show their line or a blind answer before you sit it.</p>}
        <BoardGrid board={board} filter={playing ? "all" : filter} live={playing} netlify={netlify} />
        <p className="sr" aria-live="polite">
          {announce}
        </p>
      </section>

      {ready && (
        <section className="class-sec">
          <ClassPanel state={cls} title="The class" empty="No one has sat this paper yet. Share it, and the class average shows up here after the first sitting." />
          {!netlify && (
            <div className="share panel">
              <p className="mono muted">Share this paper</p>
              <p className="share-url mono">{shareUrl}</p>
              <p className="muted">Others see the titles and sites of your sources, never your links.</p>
              <CopyLink url={shareUrl} />
            </div>
          )}
          {netlify && (
            <div className="share panel">
              <p className="mono muted">The pieces</p>
              <ul className="plist">
                {paper.sources.map((s) => (
                  <li key={s.id}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.title}
                    </a>
                    <span className="mono muted">
                      {shortDate(sourceMeta(s.id)?.date)}
                      {s.author ? ` · ${s.author}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SitBox({ paperId, shareUrl }: { paperId: string; shareUrl: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await startSitting(paperId, name);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="sitbox">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <label className="sr" htmlFor="sit-name">
          Name on your transcript (optional)
        </label>
        <input id="sit-name" className="field" type="text" maxLength={60} placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
        <button type="submit" className="btn btn-p" disabled={busy}>
          {busy ? "Opening the paper…" : "Sit the paper"}
        </button>
        <CopyLink url={shareUrl} label="Copy the link" />
      </form>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function PaperSkeleton() {
  return (
    <div className="wrap paperp" aria-busy="true">
      <div className="page-head">
        <span className="sk" style={{ width: 160, height: 14 }} />
        <span className="sk" style={{ width: "min(560px, 90%)", height: 64, marginTop: 20 }} />
        <span className="sk" style={{ width: "min(520px, 80%)", height: 18, marginTop: 22 }} />
      </div>
      <div className="bgrid" style={{ marginTop: 56 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="scard">
            <span className="sk" style={{ width: "40%", height: 11 }} />
            <span className="sk" style={{ width: "85%", height: 20, marginTop: 14 }} />
            <span className="sk" style={{ width: "95%", height: 12, marginTop: 22 }} />
            <span className="sk" style={{ width: "75%", height: 12, marginTop: 8 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
