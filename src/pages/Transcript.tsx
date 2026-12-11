import { useEffect, useState } from "react";
import { api, mySittings, type Revealed, type Transcript } from "../api.ts";
import { MarkView } from "./Sitting.tsx";

function Resit({ sid }: { sid: string }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof api.resit>> | null>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<Revealed | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.resit(sid).then((s) => {
      setState(s);
      setResult(s.result ?? null);
    }, (e) => setError(e.message));
  }, [sid]);
  if (error) return <p className="error">{error}</p>;
  if (!state) return null;
  if (!state.question) return <p className="muted">{state.message}</p>;
  const send = async (answer: string | null) => {
    try {
      setResult(await api.answerResit(sid, answer));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <fieldset>
      <legend>This morning's resit ({state.day})</legend>
      <p>
        {state.question.question} <span className="muted">(from {state.question.sourceTitle})</span>
      </p>
      {result ? (
        <MarkView r={result} />
      ) : (
        <>
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          <button disabled={!text.trim()} onClick={() => send(text)}>
            Mark it
          </button>{" "}
          <button onClick={() => send(null)}>Still don't remember</button>
        </>
      )}
    </fieldset>
  );
}

export function TranscriptPage({ tid }: { tid: string }) {
  const [t, setT] = useState<Transcript | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.transcript(tid).then(setT, (e) => setError(e.message));
  }, [tid]);
  if (error) return <p className="error">{error}</p>;
  if (!t) return <p>Loading…</p>;
  const sid = mySittings.forTranscript(tid);
  const mins = Math.floor(t.seconds / 60);

  return (
    <>
      <h1>
        Transcript: {t.name}, <a href={`/p/${t.paperId}`}>{t.paperTitle}</a>
      </h1>
      <p>
        <strong>Kept {t.keptPct}%</strong> of what was read. {t.counts.kept} kept, {t.counts.partly} partly, {t.counts.faded} faded, {t.counts.unanswered} unanswered. Time:{" "}
        {mins}m {t.seconds % 60}s.
      </p>
      <h2>By source</h2>
      <ul>
        {t.perSource.map((s) => (
          <li key={s.sourceId}>
            {s.url ? <a href={s.url}>{s.title}</a> : s.title}
            {!s.url && s.site ? <span className="muted"> ({s.site})</span> : null}: {s.score} / {s.of} ({s.pct}%)
          </li>
        ))}
      </ul>
      <h2>What stuck</h2>
      {t.stuck.length ? (
        t.stuck.map((i) => (
          <div className="card" key={i.questionId}>
            <p>
              {i.n}. {i.question}
            </p>
            {t.sharedAnswers && i.answer && <p>Answer: {i.answer}</p>}
            {i.quote && <blockquote>“{i.quote}” — {i.sourceTitle}</blockquote>}
          </div>
        ))
      ) : (
        <p className="muted">Nothing yet.</p>
      )}
      <h2>What faded</h2>
      {t.faded.map((i) => (
        <div className="card" key={i.questionId}>
          <p>
            {i.n}. {i.question} <span className="muted">({i.verdict})</span>
          </p>
          {t.sharedAnswers && i.answer && <p>Answer: {i.answer}</p>}
          {i.quote ? <blockquote>The line you forgot: “{i.quote}” — {i.url ? <a href={i.url}>{i.sourceTitle}</a> : `${i.sourceTitle}${i.site ? ` (${i.site})` : ""}`}</blockquote> : <p className="muted">Answer key: {i.answerKey}</p>}
        </div>
      ))}
      {sid && <Resit sid={sid} />}
      <p className="muted">
        Share: <code>{location.href}</code>
      </p>
    </>
  );
}
