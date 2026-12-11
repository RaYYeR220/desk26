import { useEffect, useState } from "react";
import type { Revealed, Verdict } from "../api.ts";
import { p2, plain, shortDate } from "../lib/format.ts";
import { splitQuote } from "../lib/highlight.ts";
import { Glyph } from "./ui.tsx";

const VERDICTS: Verdict[] = ["kept", "partly", "faded"];

/**
 * One marked answer: the marker's three probabilities settle, the verdict lands, then the
 * line the question came from, with the part that carries the answer marked.
 */
export function MarkCard({ r, fresh, date }: { r: Revealed; fresh: boolean; date?: string }) {
  const [step, setStep] = useState(fresh ? 0 : 3);
  useEffect(() => {
    if (!fresh || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStep(3);
      return;
    }
    const a = requestAnimationFrame(() => setStep(1));
    const b = setTimeout(() => setStep(2), 950);
    const c = setTimeout(() => setStep(3), 1450);
    return () => {
      cancelAnimationFrame(a);
      clearTimeout(b);
      clearTimeout(c);
    };
  }, [fresh]);

  const [before, mark, after] = r.quote ? splitQuote(plain(r.quote), r.answerKey) : ["", "", ""];
  const leaned = r.choice && r.choice !== r.verdict ? r.choice : null;

  return (
    <section className={`markc s${step}`} aria-label="Your mark">
      <div className="markc-body">
        <div className="mk-yours">
          <p className="label">Your answer</p>
          <p className={`yours ${r.dontRemember ? "idk" : ""}`}>{r.dontRemember ? "I don't remember" : (r.answer ?? "")}</p>
          {r.blindAnswer && (
            <p className="mk-blind">
              <em className="mono">gpt-6-luna, without the text</em>“{plain(r.blindAnswer)}”
            </p>
          )}
        </div>
        <div className="mk-rules">
          <p className="label">Marked by the Decisions API</p>
          <div className={`rules ${r.dontRemember ? "skip" : ""}`}>
            {VERDICTS.map((v) => {
              const p = r.probabilities[v] ?? 0;
              return (
                <div key={v} className={`rule ${step >= 2 && r.verdict === v ? "win" : ""}`}>
                  <Glyph kind={v} label={false} />
                  <span className="w">{v}</span>
                  <span className="track">
                    <i style={{ width: r.dontRemember || step < 1 ? 0 : `${p * 100}%` }} />
                  </span>
                  <span className="v mono">{r.dontRemember ? "" : p2(p)}</span>
                </div>
              );
            })}
          </div>
          <div className="verdict" aria-live="polite">
            {step >= 2 && (
              <>
                <Glyph kind={r.verdict} large />
                <span className="vw">{r.verdict}</span>
                <span className="vc mono">{r.dontRemember ? "no model call" : r.confidence !== null ? `confidence ${p2(r.confidence)}` : ""}</span>
              </>
            )}
          </div>
          {r.checks && !r.dontRemember && step >= 2 && (
            <ul className="mk-checks mono" aria-label="The marker's checks">
              <li>
                states the key's specific <b>{p2(r.checks.specific)}</b>
              </li>
              <li>
                says something the line contradicts <b>{p2(r.checks.contradicts)}</b>
              </li>
              <li>
                right direction <b>{p2(r.checks.direction)}</b>
              </li>
            </ul>
          )}
          <p className="mk-note">
            {r.dontRemember
              ? "“I don't remember” is marked faded without asking the marker."
              : r.checks
                ? "Kept needs the marker sure of the specific and nothing that contradicts it; a wrong specific fades. Kept counts 1, partly a half."
                : leaned
                  ? `The marker leaned ${leaned}. An answer counts as kept only when the marker is at least 60% sure.`
                  : "Kept counts 1, partly a half, faded nothing."}
          </p>
        </div>
      </div>
      <div className="mk-line">
        {r.quote ? (
          <>
            <p className="label amber">{r.verdict === "kept" ? "The line that stayed" : "The line you forgot"}</p>
            <blockquote className="quote">
              {before}
              {mark && <mark className={step >= 3 ? "sweep" : ""}>{mark}</mark>}
              {after}
            </blockquote>
          </>
        ) : (
          <>
            <p className="label amber">What the examiner expected</p>
            <p className="quote">{r.answerKey}</p>
            <p className="muted mk-mem">Set from the examiner's knowledge of the book; Desk 26 can't check you read it.</p>
          </>
        )}
        <p className="meta">
          {r.url ? (
            <a href={r.url} target="_blank" rel="noopener noreferrer">
              {r.sourceTitle} <span aria-hidden="true">↗</span>
            </a>
          ) : (
            <span className="t">{r.sourceTitle}</span>
          )}
          {!r.url && r.site && r.site !== r.sourceTitle && <span className="mono">{r.site}</span>}
          {date && <span className="mono">{shortDate(date, true)}</span>}
        </p>
      </div>
    </section>
  );
}
