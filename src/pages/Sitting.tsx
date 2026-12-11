import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, mySittings, sittingPaper, type PublicPaper, type PublicQuestion, type Revealed } from "../api.ts";
import { MarkCard } from "../components/MarkCard.tsx";
import { Glyph, Link, useTitle } from "../components/ui.tsx";
import { keptScore, plural, shortDate } from "../lib/format.ts";
import { isNetlify, sourceMeta } from "../lib/netlify.ts";
import { navigate } from "../router.ts";
import { NotFound } from "./NotFound.tsx";
import "../styles/sitting.css";

type Load = { kind: "loading" } | { kind: "missing" } | { kind: "error"; message: string } | { kind: "ok"; paper: PublicPaper };
type Send = { kind: "idle" } | { kind: "marking"; dontRemember: boolean } | { kind: "error"; message: string; code: string };

export default function SittingPage({ sid, start }: { sid: string; start?: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [marks, setMarks] = useState<Record<string, Revealed>>({});
  const [fresh, setFresh] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [send, setSend] = useState<Send>({ kind: "idle" });
  const [pensDown, setPensDown] = useState(false);
  const [share, setShare] = useState(false);
  const [finishing, setFinishing] = useState<string | null | "busy">(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const paper = load.kind === "ok" ? load.paper : null;
  const netlify = isNetlify(paper);
  useTitle(paper ? `Sitting ${netlify ? "Netlify's 2026 exam" : paper.title} · Desk 26` : "Sitting · Desk 26");

  const questions = useMemo(() => (paper ? [...paper.questions].sort((a, b) => a.n - b.n) : []), [paper]);

  const loadSitting = useCallback(async () => {
    try {
      const s = await api.sitting(sid, sittingPaper.get(sid));
      if (s.transcriptId) {
        navigate(`/t/${s.transcriptId}`, { replace: true });
        return;
      }
      sittingPaper.remember(sid, s.paper.id);
      const byQ = Object.fromEntries(s.marks.map((m) => [m.questionId, m]));
      setMarks(byQ);
      const qs = [...s.paper.questions].sort((a, b) => a.n - b.n);
      const wanted = start ? qs.findIndex((q) => q.id === start) : -1;
      const firstOpen = qs.findIndex((q) => !byQ[q.id]);
      setAt(wanted >= 0 ? wanted : firstOpen >= 0 ? firstOpen : 0);
      if (firstOpen < 0 && qs.length) setPensDown(true);
      setLoad({ kind: "ok", paper: s.paper });
    } catch (e) {
      const err = e as ApiError;
      setLoad(err.status === 404 ? { kind: "missing" } : { kind: "error", message: err.message });
    }
  }, [sid, start]);

  useEffect(() => {
    loadSitting();
  }, [loadSitting]);

  const q: PublicQuestion | undefined = questions[at];
  const mark = q ? marks[q.id] : undefined;
  const answered = questions.filter((x) => marks[x.id]).length;

  useEffect(() => {
    if (pensDown) return;
    if (mark) nextRef.current?.focus({ preventScroll: true });
    else answerRef.current?.focus({ preventScroll: true });
  }, [at, mark, pensDown]);

  const submit = async (dontRemember: boolean) => {
    if (!q || !paper || send.kind === "marking") return;
    const text = (drafts[q.id] ?? "").trim();
    if (!dontRemember && !text) return;
    setSend({ kind: "marking", dontRemember });
    try {
      const r = await api.answer(sid, q.id, dontRemember ? null : text, paper.id);
      setMarks((m) => ({ ...m, [q.id]: r }));
      setFresh(q.id);
      setSend({ kind: "idle" });
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "finished") return loadSitting();
      setSend({ kind: "error", message: err.message, code: err.code });
    }
  };

  const next = () => {
    const after = questions.findIndex((x, i) => i > at && !marks[x.id]);
    const before = questions.findIndex((x) => !marks[x.id]);
    const to = after >= 0 ? after : before;
    setSend({ kind: "idle" });
    if (to < 0) setPensDown(true);
    else setAt(to);
    scrollTo({ top: 0, behavior: "smooth" });
  };

  const finish = async () => {
    setFinishing("busy");
    try {
      const t = await api.finish(sid, share);
      mySittings.remember(t.id, sid);
      navigate(`/t/${t.id}`);
    } catch (e) {
      setFinishing((e as Error).message);
    }
  };

  if (load.kind === "missing") return <NotFound title="There's no sitting here." detail="The link may be cut short. Start a new sitting from the paper's page, or sit Netlify's 2026 exam." />;
  if (load.kind === "error")
    return (
      <div className="wrap page-head">
        <h1 className="display">The desk didn't answer.</h1>
        <p className="lede">{load.message}</p>
        <div className="ctas left" style={{ marginTop: 28 }}>
          <button type="button" className="btn btn-p" onClick={() => loadSitting()}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!paper || !q) return <SittingSkeleton />;

  const counts = { kept: 0, partly: 0, faded: 0 };
  for (const m of Object.values(marks)) counts[m.verdict]++;
  const meta = netlify ? sourceMeta(q.sourceId) : undefined;
  const marking = send.kind === "marking";

  return (
    <div className="wrap sitp">
      <div className="sit-bar">
        <Link href={`/p/${paper.alias ?? paper.id}`} className="sit-paper">
          {netlify ? "Netlify's 2026 exam" : paper.title}
        </Link>
        <div className="sit-prog">
          <span className="mono">{pensDown ? `${answered} of ${questions.length} answered` : `${at + 1} of ${questions.length}`}</span>
          <ol aria-label="Questions">
            {questions.map((x, i) => {
              const m = marks[x.id];
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    className={`${i === at && !pensDown ? "cur" : ""} ${m ? "done" : ""}`}
                    aria-label={`Question ${x.n}${m ? `, ${m.verdict}` : ", not answered yet"}`}
                    aria-current={i === at && !pensDown ? "step" : undefined}
                    onClick={() => {
                      setPensDown(false);
                      setSend({ kind: "idle" });
                      setAt(i);
                    }}
                  >
                    {m ? <Glyph kind={m.verdict} label={false} /> : <span className="mono">{x.n}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      {pensDown ? (
        <section className="pens">
          <p className="eyebrow">Pens down</p>
          <h1 className="display">
            {answered === questions.length ? "That's the paper." : `${plural(questions.length - answered, "question")} still open.`}
          </h1>
          <p className="lede">
            {answered === questions.length
              ? `You kept ${keptScore(counts)} of ${questions.length}: ${counts.kept} kept, ${counts.partly} partly, ${counts.faded} faded. The transcript lists what stuck and every line you forgot.`
              : "Unanswered questions count as not kept. You can go back to them, or finish now."}
          </p>
          <div className="pens-glyphs" aria-hidden="true">
            {questions.map((x) => (
              <Glyph key={x.id} kind={marks[x.id]?.verdict ?? "unanswered"} large label={false} />
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
            <span className="box" aria-hidden="true" />
            Put my answers in the shared transcript too (otherwise it shows marks, questions and lines only)
          </label>
          <div className="ctas left">
            <button type="button" className="btn btn-p" onClick={finish} disabled={finishing === "busy"}>
              {finishing === "busy" ? "Writing the transcript…" : "Finish and see the transcript"}
            </button>
            {answered < questions.length && (
              <button type="button" className="btn btn-s" onClick={next}>
                Back to the open questions
              </button>
            )}
          </div>
          {finishing && finishing !== "busy" && (
            <p className="notice" role="alert">
              {finishing}
            </p>
          )}
        </section>
      ) : (
        <section className="qsec" aria-labelledby="q-text">
          <p className="q-meta mono">
            Question {q.n} · {q.kind} · from “{q.sourceTitle}”{meta ? ` · ${shortDate(meta.date)}` : ""}
          </p>
          <h1 className="q-text" id="q-text">
            {q.question}
          </h1>
          {q.check === "memory" && <p className="q-mem">Set from the examiner's knowledge of the book; Desk 26 can't check you read it.</p>}

          {mark ? (
            <>
              <MarkCard r={mark} fresh={fresh === q.id} date={meta?.date} />
              <div className="after">
                <button ref={nextRef} type="button" className="btn btn-p" onClick={next}>
                  {answered === questions.length ? "Pens down" : "Next question"} <span aria-hidden="true">→</span>
                </button>
                <span className="mono muted">Enter</span>
              </div>
            </>
          ) : (
            <div className={`answer ${marking ? "busy" : ""}`}>
              <label className="label" htmlFor="answer">
                Your answer, from memory
              </label>
              <textarea
                id="answer"
                ref={answerRef}
                className="field ans-field"
                rows={3}
                value={drafts[q.id] ?? ""}
                disabled={marking}
                placeholder="A sentence is plenty."
                onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit(false);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    submit(true);
                  }
                }}
              />
              <div className="ans-row">
                <button type="button" className="btn btn-p" disabled={marking || !(drafts[q.id] ?? "").trim()} onClick={() => submit(false)}>
                  {marking && !send.dontRemember ? "Marking it against the line…" : "Mark my answer"}
                </button>
                <button type="button" className="btn btn-s" disabled={marking} onClick={() => submit(true)}>
                  I don't remember
                </button>
                <span className="keys mono muted">Enter to mark · Shift+Enter new line · Esc I don't remember</span>
              </div>
              {marking && (
                <div className="pending" aria-live="polite">
                  <span className="sk" style={{ width: "100%", height: 6 }} />
                  <span className="sk" style={{ width: "100%", height: 6 }} />
                  <span className="sk" style={{ width: "100%", height: 6 }} />
                  <span className="mono muted">{send.dontRemember ? "Recording it as faded" : "The Decisions API is marking your answer against the line"}</span>
                </div>
              )}
              {send.kind === "error" && (
                <div className="notice" role="alert">
                  <div>
                    {send.message}
                    {send.code === "closed" && " You can still say you don't remember, which needs no marking."}
                    <div className="act">
                      {send.code !== "closed" && send.code !== "daily" && (
                        <button type="button" className="textbtn" onClick={() => submit(false)}>
                          Try again
                        </button>
                      )}
                      <button type="button" className="textbtn" onClick={() => submit(true)}>
                        I don't remember it
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SittingSkeleton() {
  return (
    <div className="wrap sitp" aria-busy="true">
      <div className="sit-bar">
        <span className="sk" style={{ width: 180, height: 14 }} />
        <span className="sk" style={{ width: 260, height: 14 }} />
      </div>
      <section className="qsec">
        <span className="sk" style={{ width: 280, height: 12 }} />
        <span className="sk" style={{ width: "90%", height: 34, marginTop: 18 }} />
        <span className="sk" style={{ width: "70%", height: 34, marginTop: 10 }} />
        <span className="sk" style={{ width: "100%", height: 110, marginTop: 40 }} />
      </section>
    </div>
  );
}
