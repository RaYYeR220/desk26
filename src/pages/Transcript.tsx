import { useEffect, useState } from "react";
import { api, ApiError, mySittings, type ResitView, type Revealed, type Transcript, type TranscriptItem } from "../api.ts";
import { useClass } from "../components/ClassStats.tsx";
import { MarkCard } from "../components/MarkCard.tsx";
import { CopyLink, Glyph, Link, useTitle } from "../components/ui.tsx";
import { dayOf, duration, keptScore, plain, plural } from "../lib/format.ts";
import { splitQuote } from "../lib/highlight.ts";
import { NETLIFY, snapshot } from "../lib/netlify.ts";
import { NotFound } from "./NotFound.tsx";
import "../styles/sitting.css";
import "../styles/transcript.css";

type Load = { kind: "loading" } | { kind: "missing" } | { kind: "error"; message: string } | { kind: "ok"; t: Transcript };

export default function TranscriptPage({ tid }: { tid: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const sid = mySittings.forTranscript(tid);
  const mine = sid !== null;
  const [showLines, setShowLines] = useState(mine);
  const t = load.kind === "ok" ? load.t : null;
  const cls = useClass(t?.paperId);
  useTitle(t ? `${t.keptPct}% kept · ${t.paperTitle} · Desk 26` : "Transcript · Desk 26");

  const fetchIt = () =>
    api.transcript(tid).then(
      (x) => setLoad({ kind: "ok", t: x }),
      (e: ApiError) => setLoad(e.status === 404 ? { kind: "missing" } : { kind: "error", message: e.message }),
    );
  useEffect(() => {
    fetchIt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tid]);

  if (load.kind === "missing") return <NotFound title="There's no transcript here." detail="The link may be cut short. Transcripts appear once a sitting is finished." />;
  if (load.kind === "error")
    return (
      <div className="wrap page-head">
        <h1 className="display">The desk didn't answer.</h1>
        <p className="lede">{load.message}</p>
        <div className="ctas left" style={{ marginTop: 28 }}>
          <button type="button" className="btn btn-p" onClick={fetchIt}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!t) return <TranscriptSkeleton />;

  const n = t.items.length;
  const paperUrl = `${location.origin}/p/${t.paperId}`;
  const byId = new Map(t.items.map((i) => [i.questionId, i]));
  const isNetlifyPaper = t.paperId === snapshot.paper.id;
  const paperName = isNetlifyPaper ? "Netlify's 2026 exam" : t.paperTitle;
  const classLine =
    cls.kind === "ok" && cls.stats.sittings > 1 && cls.stats.averageKeptPct !== null
      ? `The class average is ${cls.stats.averageKeptPct}% across ${plural(cls.stats.sittings, "sitting")}; this one is ${t.keptPct > cls.stats.averageKeptPct ? "above" : t.keptPct < cls.stats.averageKeptPct ? "below" : "right on"} it.`
      : cls.kind === "ok" && cls.stats.sittings === 1
        ? "The first sitting of this paper: the class average starts here."
        : null;

  return (
    <div className="wrap trp">
      <header className="tr-head">
        <p className="eyebrow">
          Transcript · {t.name} · <Link href={`/p/${isNetlifyPaper ? NETLIFY : t.paperId}`}>{paperName}</Link>
        </p>
        <div className="tr-hero">
          <div className="kept-fig">
            <b>
              {t.keptPct}
              <small>%</small>
            </b>
            <span>of what was read, kept</span>
          </div>
          <div className="tr-side">
            <p className="tr-score">
              {keptScore(t.counts)} of {n} questions
              <span className="muted"> · kept counts 1, partly a half</span>
            </p>
            <ul className="tr-counts">
              <li>
                <Glyph kind="kept" /> {t.counts.kept} kept
              </li>
              <li>
                <Glyph kind="partly" /> {t.counts.partly} partly
              </li>
              <li>
                <Glyph kind="faded" /> {t.counts.faded} faded
              </li>
              {t.counts.unanswered > 0 && (
                <li>
                  <Glyph kind="unanswered" /> {t.counts.unanswered} unanswered
                </li>
              )}
            </ul>
            <p className="mono muted tr-time">
              Sat {dayOf(t.finishedAt)} · took {duration(t.seconds)}
            </p>
            {classLine && <p className="tr-class">{classLine}</p>}
          </div>
        </div>
        <div className="tr-share">
          {mine ? (
            <>
              <CopyLink url={paperUrl} label="Copy “sit my paper” link" />
              <CopyLink url={location.href} label="Copy this transcript" />
            </>
          ) : (
            <>
              <Link className="btn btn-p btn-sm" href={`/p/${isNetlifyPaper ? NETLIFY : t.paperId}`}>
                Sit this paper yourself
              </Link>
              <CopyLink url={location.href} label="Copy this transcript" />
            </>
          )}
        </div>
      </header>

      <section className="tr-sources" aria-labelledby="by-src">
        <h2 className="h3" id="by-src">
          By source
        </h2>
        <ol>
          {t.perSource.map((s) => (
            <li key={s.sourceId}>
              <span className="ts-t">
                {s.url ? (
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    {s.title}
                  </a>
                ) : (
                  s.title
                )}
                {!s.url && s.site && s.site !== s.title && <span className="mono muted"> {s.site}</span>}
              </span>
              <span className="ts-g">
                {t.items
                  .filter((i) => i.sourceId === s.sourceId)
                  .map((i) => (
                    <Glyph key={i.questionId} kind={i.verdict} />
                  ))}
              </span>
              <span className="ts-p mono">{s.pct}%</span>
            </li>
          ))}
        </ol>
      </section>

      {!showLines && (
        <div className="notice spoil">
          <div>
            The lines below give away the answers. If you haven't sat this paper yet, sit it first.
            <div className="act">
              <button type="button" className="textbtn" onClick={() => setShowLines(true)}>
                Show the lines anyway
              </button>
              <Link className="link" href={`/p/${isNetlifyPaper ? NETLIFY : t.paperId}`}>
                Sit the paper
              </Link>
            </div>
          </div>
        </div>
      )}

      <section className="tr-lists">
        <div>
          <h2 className="h3">
            What stuck <span className="mono muted">{t.stuck.length}</span>
          </h2>
          {t.stuck.length ? (
            <ol>
              {t.stuck.map((i) => (
                <Item key={i.questionId} i={i} show={showLines} shared={t.sharedAnswers} />
              ))}
            </ol>
          ) : (
            <p className="muted none">Nothing counted as kept this time. Every line is on the right, so the next sitting starts from there.</p>
          )}
        </div>
        <div>
          <h2 className="h3">
            What faded <span className="mono muted">{t.faded.length}</span>
          </h2>
          {t.faded.length ? (
            <ol>
              {t.faded.map((i) => (
                <Item key={i.questionId} i={byId.get(i.questionId) ?? i} show={showLines} shared={t.sharedAnswers} />
              ))}
            </ol>
          ) : (
            <p className="muted none">Nothing faded. Every question was kept.</p>
          )}
        </div>
      </section>

      {sid && t.faded.length > 0 && <Resit sid={sid} />}
    </div>
  );
}

function Item({ i, show, shared }: { i: TranscriptItem; show: boolean; shared: boolean }) {
  const [before, mark, after] = i.quote ? splitQuote(plain(i.quote), i.answerKey) : ["", "", ""];
  return (
    <li className={`tr-item ${i.verdict}`}>
      <p className="ti-k mono">
        <Glyph kind={i.verdict} label={false} /> {i.verdict} · question {i.n} · {i.sourceTitle}
      </p>
      <p className="ti-q">{i.question}</p>
      {shared && i.answer && <p className="ti-a">Answered: “{i.answer}”</p>}
      {show &&
        (i.quote ? (
          <blockquote className="ti-quote">
            {before}
            {mark && <mark>{mark}</mark>}
            {after}
          </blockquote>
        ) : (
          <p className="ti-quote">Expected: {i.answerKey}</p>
        ))}
    </li>
  );
}

function Resit({ sid }: { sid: string }) {
  const [state, setState] = useState<ResitView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ r: Revealed; fresh: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.resit(sid).then(
      (s) => {
        setState(s);
        if (s.result) setResult({ r: s.result, fresh: false });
      },
      (e: Error) => setError(e.message),
    );
  }, [sid]);
  const send = async (answer: string | null) => {
    setBusy(true);
    setError(null);
    try {
      setResult({ r: await api.answerResit(sid, answer), fresh: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!state && !error) return null;
  return (
    <section className="tr-resit panel" aria-labelledby="resit-h">
      <p className="eyebrow">
        <span className="dot" /> One faded question a morning
      </p>
      {state?.question ? (
        <>
          <h2 className="h3" id="resit-h">
            {state.question.question}
          </h2>
          <p className="mono muted rs-meta">
            Today's resit · from “{state.question.sourceTitle}” · a new one each day until nothing has faded
          </p>
          {result ? (
            <MarkCard r={result.r} fresh={result.fresh} />
          ) : (
            <form
              className="rs-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) send(text);
              }}
            >
              <label className="sr" htmlFor="resit-answer">
                Your answer
              </label>
              <input id="resit-answer" className="field" type="text" value={text} placeholder="From memory" onChange={(e) => setText(e.target.value)} disabled={busy} />
              <button type="submit" className="btn btn-p" disabled={busy || !text.trim()}>
                {busy ? "Marking…" : "Mark it"}
              </button>
              <button type="button" className="btn btn-s" disabled={busy} onClick={() => send(null)}>
                Still don't remember
              </button>
            </form>
          )}
        </>
      ) : (
        <p id="resit-h">{state?.message ?? "Nothing faded. Nothing to resit."}</p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function TranscriptSkeleton() {
  return (
    <div className="wrap trp" aria-busy="true">
      <div className="tr-head">
        <span className="sk" style={{ width: 240, height: 14 }} />
        <span className="sk" style={{ width: 260, height: 120, marginTop: 26 }} />
        <span className="sk" style={{ width: "60%", height: 16, marginTop: 26 }} />
      </div>
    </div>
  );
}
