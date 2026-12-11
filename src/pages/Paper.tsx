import { useEffect, useState } from "react";
import { api, type ClassStats, type PaperEvent, type PublicPaper } from "../api.ts";
import { navigate } from "../App.tsx";

function describe(e: PaperEvent): string {
  switch (e.type) {
    case "paper.started":
      return `The board starts on ${e.sources} sources (estimated ${e.estimateCredits.toFixed(3)} credits).`;
    case "source.read":
      return `Read ${e.sourceId} "${e.title}" (${e.basis === "memory" ? "title only" : `${e.chars} chars`}).`;
    case "source.unreadable":
      return `Couldn't read ${e.sourceId} "${e.title}": ${e.reason}.`;
    case "source.failed":
      return `${e.sourceId} "${e.title}": ${e.reason}.${e.detail ? ` (${e.detail})` : ""}`;
    case "question.drafted":
      return `Drafted ${e.questionId} (${e.kind}) from ${e.sourceId}: ${e.question}`;
    case "question.rejectedShape":
      return `Rejected ${e.questionId}: it ${e.reason}.`;
    case "question.quoteMissing":
      return `Struck ${e.questionId}: its supporting quote isn't in the text.`;
    case "question.struckBlind":
      return `Struck ${e.questionId}: a model answered it without reading (p=${e.probability.toFixed(2)}): "${e.blindAnswer}"`;
    case "question.accepted":
      return e.probability === null ? `Kept ${e.questionId} (set from the examiner's knowledge; can't be read-checked).` : `Kept ${e.questionId}: the blind model missed it (p=${e.probability.toFixed(2)}).`;
    case "question.dropped":
      return `Dropped ${e.questionId}: ${e.reason}.`;
    case "paper.ready":
      return `Paper ready: ${e.stats.drafted} drafted, ${e.stats.quoteMissing} without a real quote, ${e.stats.struckBlind} answerable without reading, ${e.stats.selected} on the paper. ${e.stats.credits.toFixed(3)} credits.`;
    case "paper.failed":
      return `The paper failed: ${e.reason}`;
  }
}

export function PaperPage({ id }: { id: string }) {
  const [paper, setPaper] = useState<PublicPaper | null>(null);
  const [events, setEvents] = useState<PaperEvent[]>([]);
  const [cls, setCls] = useState<ClassStats | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.paper(id).then(setPaper, (e) => setError(e.message));
    api.classStats(id).then(setCls, () => {});
    const es = new EventSource(`/api/papers/${id}/events`);
    const types = ["paper.started", "source.read", "source.unreadable", "source.failed", "question.drafted", "question.rejectedShape", "question.quoteMissing", "question.struckBlind", "question.accepted", "question.dropped", "paper.ready", "paper.failed"];
    for (const t of types) {
      es.addEventListener(t, (m) => {
        const e = JSON.parse((m as MessageEvent).data) as PaperEvent;
        setEvents((prev) => (prev.some((x) => x.seq === e.seq) ? prev : [...prev, e]));
        if (t === "paper.ready" || t === "paper.failed") {
          es.close();
          api.paper(id).then(setPaper, () => {});
        }
      });
    }
    return () => es.close();
  }, [id]);

  const sit = async () => {
    try {
      const { sittingId } = await api.sit(paper!.id, name);
      navigate(`/s/${sittingId}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error && !paper) return <p className="error">{error}</p>;
  if (!paper) return <p>Loading…</p>;

  return (
    <>
      <h1>{paper.title}</h1>
      <p>
        Status: <strong>{paper.status}</strong>
        {paper.failure ? ` — ${paper.failure}` : ""}
      </p>
      {paper.status === "ready" && (
        <p className="muted">
          The board drafted {paper.stats.drafted}, struck {paper.stats.quoteMissing} whose quote wasn't in the text and {paper.stats.struckBlind} a model could answer
          without reading, and kept {paper.stats.selected}. Share this page to let others sit it: <code>{location.origin}/p/{paper.alias ?? paper.id}</code>
        </p>
      )}

      <h2>Watch the board</h2>
      <div className="log">
        {events.map((e) => (
          <div key={e.seq}>
            {e.seq}. {describe(e)}
          </div>
        ))}
        {paper.status === "setting" && <div className="muted">…</div>}
      </div>

      <h2>Sources</h2>
      <ul>
        {paper.sources.map((s) => (
          <li key={s.id}>
            {s.id}: {s.url ? <a href={s.url}>{s.title}</a> : s.title} {s.author ? `— ${s.author}` : ""} {!s.url && s.site && s.site !== s.title ? <span className="muted">({s.site})</span> : null}{" "}
            <span className="muted">[{s.status}{s.reason ? `: ${s.reason}` : ""}]</span>
          </li>
        ))}
      </ul>

      {paper.status === "ready" && (
        <>
          <h2>The paper ({paper.questions.length} questions)</h2>
          {paper.memoryNote && <p className="muted">Questions marked * were {paper.memoryNote.toLowerCase()}</p>}
          <ol>
            {paper.questions.map((q) => (
              <li key={q.id}>
                {q.question} <span className="muted">({q.kind}, from {q.sourceTitle}){q.check === "memory" ? " *" : ""}</span>
              </li>
            ))}
          </ol>
          <fieldset>
            <legend>Sit this paper</legend>
            <input type="text" placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /> <button onClick={sit}>Start the clock</button>
          </fieldset>
          {cls && cls.sittings > 0 && (
            <>
              <h2>The class</h2>
              <p>
                {cls.sittings} sitting{cls.sittings === 1 ? "" : "s"}, average kept {cls.averageKeptPct}%.
                {cls.hardest && ` Hardest: question ${cls.perQuestion.find((q) => q.questionId === cls.hardest)?.n}.`}
              </p>
              <ol>
                {cls.perQuestion.map((q) => (
                  <li key={q.questionId}>
                    kept by {q.keptRate === null ? "—" : `${Math.round(q.keptRate * 100)}%`} <span className="muted">{q.question}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}
