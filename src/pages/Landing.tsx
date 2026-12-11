import { useEffect, useMemo, useState } from "react";
import { api, type PublicPaper } from "../api.ts";
import { ClassPanel, useClass } from "../components/ClassStats.tsx";
import { MonthBand } from "../components/MonthBand.tsx";
import { Nav } from "../components/Shell.tsx";
import { Glyph, Link, Reveal, useTitle } from "../components/ui.tsx";
import { plain, shortDate } from "../lib/format.ts";
import { monthCards, NETLIFY, nothingKept, showcaseStrike, snapshot, sourceMeta } from "../lib/netlify.ts";
import { startSitting } from "../lib/sit.ts";
import "../styles/landing.css";

const INPUTS = ["links", "notes", "Kindle highlights", "bookmarks", "Readwise", "Goodreads"];

export function Landing() {
  useTitle("Desk 26 · What you read in 2026, examined");
  // First paint from the build-time copy of the paper; the live paper replaces it when it answers.
  const [paper, setPaper] = useState<PublicPaper>(snapshot.paper);
  const [sitError, setSitError] = useState<string | null>(null);
  const cls = useClass(NETLIFY);

  useEffect(() => {
    let live = true;
    api.paper(NETLIFY).then(
      (p) => {
        if (live && p.status === "ready" && Array.isArray(p.drafts) && p.drafts.length) setPaper(p);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  const cards = useMemo(() => monthCards(paper), [paper]);
  const st = paper.stats;
  const preBlind = st.rejectedShape + st.quoteMissing;
  const tried = st.drafted - preBlind - st.dropped;
  const strike = showcaseStrike(paper);
  const strikeSource = strike ? paper.sources.find((s) => s.id === strike.sourceId) : undefined;
  const empty = nothingKept(paper);

  const sit = async (questionId?: string) => {
    setSitError(null);
    try {
      await startSitting(NETLIFY, "", questionId);
    } catch (e) {
      setSitError((e as Error).message);
    }
  };

  return (
    <>
      <section className="hero">
        <Nav path="/" />
        <div className="hero-body">
          <div className="wrap head">
            <h1 className="display rise d1">
              What you read in 2026, <span>examined.</span>
            </h1>
            <p className="sub rise d2">
              Bring your year's reading. One model sets questions from each piece, quoting the exact line. A second model, from another provider, strikes every question it can answer
              without reading. Sit what's left and see what stayed.
            </p>
            <div className="ctas rise d3">
              <Link className="btn btn-p" href="/new">
                Set my exam
              </Link>
              <Link className="btn btn-s" href={`/p/${NETLIFY}`}>
                Sit Netlify's 2026 exam <span className="arrow">→</span>
              </Link>
            </div>
          </div>
          <div className="wrap object rise d4">
            <MonthBand cards={cards} onSit={sit} />
            {sitError && (
              <p className="notice sit-err" role="alert">
                {sitError}
              </p>
            )}
          </div>
          <p className="wrap proof rise d4">
            Set on Netlify AI Gateway: written by <code>claude-haiku-5-5</code>, struck by <code>gpt-6-luna</code>, marked by the Decisions API · Netlify's 2026 paper:{" "}
            <b>{st.drafted}</b> drafted, <b>{st.struckBlind}</b> struck, <b>{st.selected}</b> kept
          </p>
        </div>
      </section>

      <section className="wrap how" id="how" aria-labelledby="how-h">
        <Reveal>
          <p className="eyebrow">How it's set</p>
          <h2 className="h2" id="how-h">
            A question you can pass without reading doesn't make the paper.
          </h2>
        </Reveal>
        <Reveal as="div" className="steps">
          <ol>
            <li>
              <div className="fig">
                <b>{st.drafted}</b>
                <span>drafted</span>
              </div>
              <h3>Drafted with the exact line</h3>
              <p>
                <code>claude-haiku-5-5</code> reads each piece and drafts two questions, each with the line that answers it, copied word for word. Checks with no model in them drop
                any line the piece doesn't contain and any question that asks two things at once: {preBlind} on Netlify's paper.
              </p>
            </li>
            <li>
              <div className="fig on">
                <b>{st.struckBlind}</b>
                <span>
                  <Glyph kind="struck" label={false} /> struck
                </span>
              </div>
              <h3>Struck if answerable blind</h3>
              <p>
                <code>gpt-6-luna</code>, from another provider, answers every question without the text. When the Decisions API says it stated the key fact, the question is
                struck: {st.struckBlind} of the {tried} it tried.
              </p>
            </li>
            <li>
              <div className="fig">
                <b>{st.selected}</b>
                <span>
                  <Glyph kind="kept" label={false} /> on the paper
                </span>
              </div>
              <h3>Marked by the Decisions API</h3>
              <p>You answer from memory. Each answer is marked kept, partly or faded, with the marker's probabilities, and every miss quotes back the line you forgot.</p>
            </li>
          </ol>
        </Reveal>

        {strike && strikeSource && (
          <Reveal as="div" className="example">
            <figure className="panel">
              <figcaption className="mono">
                <span>Struck from Netlify's paper</span>
                <span>
                  {strikeSource.title} · {shortDate(sourceMeta(strike.sourceId)?.date)}
                </span>
              </figcaption>
              <p className="ex-q">
                <s>{strike.question}</s>
              </p>
              <div className="ex-cols">
                <div>
                  <p className="mono muted">gpt-6-luna, without the text</p>
                  <p>“{plain(strike.blindAnswer ?? "")}”</p>
                </div>
                <div>
                  <p className="mono muted">the line it came from</p>
                  <blockquote>“{plain(strike.quote ?? "")}”</blockquote>
                </div>
              </div>
              <p className="ex-v mono">
                <Glyph kind="struck" label={false} /> struck · answered without reading · p {strike.probability?.toFixed(2)}
              </p>
            </figure>
          </Reveal>
        )}
      </section>

      <section className="wrap exam" aria-labelledby="exam-h">
        <Reveal>
          <p className="eyebrow">
            <span className="dot" /> The judges' paper
          </p>
          <h2 className="h2" id="exam-h">
            Netlify's 2026 exam
          </h2>
          <p className="lede">
            Set by the same board from {paper.sources.length} of Netlify's own 2026 posts, from “{paper.sources[0]?.title}” to “{paper.sources.at(-1)?.title}”. {st.selected}{" "}
            questions, no timer, marked as you go.
          </p>
          {empty && (
            <p className="lede">
              Every question drafted from {empty.titles.map((t) => `“${t}”`).join(" and ")} was struck or dropped: {empty.struck} a model answered without reading
              {empty.dropped.length ? `, ${empty.dropped.length} ${empty.dropped[0]}` : ""}.
            </p>
          )}
          <div className="ctas left">
            <button type="button" className="btn btn-p" onClick={() => sit()}>
              Sit Netlify's 2026 exam
            </button>
            <Link className="btn btn-s" href={`/p/${NETLIFY}`}>
              See how it was set <span className="arrow">→</span>
            </Link>
          </div>
        </Reveal>
        <Reveal>
          <ClassPanel state={cls} title="Who has sat it" />
        </Reveal>
      </section>

      <section className="wrap bring" aria-labelledby="bring-h">
        <Reveal className="bring-in">
          <div>
            <h2 className="h2" id="bring-h">
              Bring your own year.
            </h2>
            <p className="lede">Up to eight pieces a paper. If you share it, others see titles and sites, never your links.</p>
          </div>
          <ul className="pills" aria-label="What you can bring">
            {INPUTS.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <Link className="btn btn-p" href="/new">
            Set my exam
          </Link>
        </Reveal>
      </section>
    </>
  );
}
