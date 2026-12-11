import { useEffect, useState } from "react";
import { api, mySittings, type PublicPaper, type Revealed } from "../api.ts";
import { navigate } from "../App.tsx";

export function MarkView({ r }: { r: Revealed }) {
  const p = (v: "kept" | "partly" | "faded") => (r.probabilities[v] === undefined ? "" : ` ${v} ${Math.round(r.probabilities[v]! * 100)}%`);
  return (
    <div>
      <p>
        <strong>{r.verdict}</strong>
        {r.dontRemember ? " (you didn't remember)" : ""}
        <span className="muted">
          {p("kept")}
          {p("partly")}
          {p("faded")}
          {r.confidence !== null ? `, confidence ${Math.round(r.confidence * 100)}%` : ""}
        </span>
      </p>
      {r.quote ? (
        <blockquote>
          “{r.quote}” — {r.url ? <a href={r.url}>{r.sourceTitle}</a> : r.sourceTitle}
          {!r.url && r.site ? <span className="muted"> ({r.site})</span> : null}
        </blockquote>
      ) : (
        <p className="muted">
          Answer key: {r.answerKey} (set from the examiner's knowledge of {r.sourceTitle})
        </p>
      )}
      {r.blindAnswer && <p className="muted">A model that never read it guessed: “{r.blindAnswer}”</p>}
    </div>
  );
}

export function SittingPage({ sid }: { sid: string }) {
  const [paper, setPaper] = useState<PublicPaper | null>(null);
  const [marks, setMarks] = useState<Record<string, Revealed>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.sitting(sid, sessionStorage.getItem(`desk26.sitting.${sid}`) ?? undefined).then(
      (s) => {
        if (s.transcriptId) return navigate(`/t/${s.transcriptId}`);
        sessionStorage.setItem(`desk26.sitting.${sid}`, s.paper.id);
        setPaper(s.paper);
        setMarks(Object.fromEntries(s.marks.map((m) => [m.questionId, m])));
      },
      (e) => setError(e.message),
    );
  }, [sid]);

  const answer = async (qid: string, text: string | null) => {
    setBusy(qid);
    setError(null);
    try {
      const r = await api.answer(sid, qid, text, paper?.id);
      setMarks((m) => ({ ...m, [qid]: r }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const finish = async () => {
    try {
      const t = await api.finish(sid, share);
      mySittings.remember(t.id, sid);
      navigate(`/t/${t.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error && !paper) return <p className="error">{error}</p>;
  if (!paper) return <p>Loading…</p>;

  return (
    <>
      <h1>{paper.title}</h1>
      <p className="muted">Answer from memory. Each answer is marked as you go and shows the line it came from.</p>
      {paper.questions.map((q) => (
        <div className="card" key={q.id}>
          <p>
            <strong>{q.n}.</strong> {q.question} <span className="muted">({q.kind}, from {q.sourceTitle})</span>
          </p>
          {marks[q.id] ? (
            <>
              {marks[q.id].answer && <p>Your answer: {marks[q.id].answer}</p>}
              <MarkView r={marks[q.id]} />
            </>
          ) : (
            <>
              <textarea rows={2} value={drafts[q.id] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))} />
              <button disabled={busy !== null || !(drafts[q.id] ?? "").trim()} onClick={() => answer(q.id, drafts[q.id])}>
                {busy === q.id ? "Marking…" : "Mark my answer"}
              </button>{" "}
              <button disabled={busy !== null} onClick={() => answer(q.id, null)}>
                I don't remember
              </button>
            </>
          )}
        </div>
      ))}
      <fieldset>
        <legend>Pens down</legend>
        <label>
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Include my answers in the shareable transcript
        </label>{" "}
        <button onClick={finish}>Finish and get my transcript</button>
      </fieldset>
      {error && <p className="error">{error}</p>}
    </>
  );
}
