import { useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { windowFor, estimatePaper } from "../../server/estimate.ts";
import { api, ApiError, ownerTokens, type Origin, type SourceCandidate } from "../api.ts";
import { BudgetMeter, useBudget } from "../components/Budget.tsx";
import { Link, useTitle } from "../components/ui.tsx";
import { plural, shortDate, siteOf, thousands } from "../lib/format.ts";
import { NETLIFY } from "../lib/netlify.ts";
import { navigate } from "../router.ts";
import "../styles/new.css";

const MAX = 8;

interface Kind {
  origin: Origin;
  label: string;
  file?: string;
  fileName?: string;
  placeholder?: string;
  hint: string;
}

const KINDS: Kind[] = [
  {
    origin: "links",
    label: "Links",
    placeholder: "https://…\nhttps://…",
    hint: "Paste links to pieces you read, one per line. The board fetches each page when it sets the paper; a page it can't read (a paywall, a login) stays on your paper marked unreadable.",
  },
  {
    origin: "notes",
    label: "Notes",
    placeholder: "# What I learned about caching\nThe hit rate sat at 61 percent until…",
    hint: "Paste notes, a TIL log, anything you wrote down while reading. Blocks separated by a blank line, or by # headings, become separate pieces.",
  },
  { origin: "kindle", label: "Kindle", file: ".txt", fileName: "My Clippings.txt", hint: "Drop My Clippings.txt from your Kindle's documents folder. Highlights and notes from 2026 are grouped by book." },
  { origin: "bookmarks", label: "Bookmarks", file: ".html,.htm", fileName: "bookmarks.html", hint: "Export your bookmarks as bookmarks.html from your browser and drop it here. Pages you bookmarked in 2026 are listed." },
  { origin: "readwise", label: "Readwise", file: ".csv", fileName: "a Readwise CSV export", hint: "Drop a Readwise CSV export. Your 2026 highlights become one piece per book or article." },
  {
    origin: "goodreads",
    label: "Goodreads",
    file: ".csv",
    fileName: "your Goodreads library export",
    hint: "Drop your Goodreads library export (CSV). Books you finished in 2026 are listed. Goodreads only has titles, so their questions come from the examiner's knowledge of the book, and Desk 26 can't check you read it.",
  },
];

const ORIGIN_LABEL: Record<Origin, string> = { links: "link", notes: "note", kindle: "Kindle", bookmarks: "bookmark", readwise: "Readwise", goodreads: "Goodreads" };

function metaOf(s: SourceCandidate): string {
  const parts: string[] = [ORIGIN_LABEL[s.origin]];
  if (s.basis === "url") parts.push(siteOf(s.url) ?? "link");
  if (s.basis === "text") parts.push(`${thousands(s.chars)} chars${s.items ? ` · ${plural(s.items, "highlight")}` : ""}`);
  if (s.basis === "memory") parts.push("title only");
  if (s.date) parts.push(shortDate(s.date, true));
  return parts.join(" · ");
}

type Submit = { kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string; closed?: boolean };

export default function NewPaper() {
  useTitle("Set my exam · Desk 26");
  const budget = useBudget();
  const [tab, setTab] = useState(0);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, string>>({});
  const [reading, setReading] = useState<SourceCandidate[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string[]>>({});
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [submit, setSubmit] = useState<Submit>({ kind: "idle" });
  const [drag, setDrag] = useState(false);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = useId();
  const kind = KINDS[tab];
  const content = inputs[kind.origin] ?? "";

  const chosen = reading.filter((s) => picked.includes(s.id));
  const estimate = useMemo(
    () => (chosen.length ? estimatePaper(chosen.map((s) => ({ basis: s.basis, chars: s.text?.length ?? s.chars })), windowFor(chosen.length)) : undefined),
    [chosen],
  );
  const closed = budget.kind === "ok" && !budget.budget.open;

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === "ArrowRight" ? (i + 1) % KINDS.length : e.key === "ArrowLeft" ? (i - 1 + KINDS.length) % KINDS.length : null;
    if (to === null) return;
    e.preventDefault();
    setTab(to);
    setPreviewError(null);
    tabs.current[to]?.focus();
  };

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    setPreviewError(null);
    if (f.size > 8_000_000) return setPreviewError("That file is over 8 MB. Export a smaller range, or paste part of it.");
    const text = await f.text();
    setInputs((x) => ({ ...x, [kind.origin]: text }));
    setFiles((x) => ({ ...x, [kind.origin]: f.name }));
  };

  const addToReading = async () => {
    if (!content.trim()) return;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const p = await api.preview(kind.origin, content);
      setNotes((n) => ({ ...n, [kind.origin]: p.notes }));
      if (!p.sources.length) {
        setPreviewError(`Nothing to add from this ${kind.label === "Links" ? "paste" : "file"}. ${p.notes.join(" ")}`);
        return;
      }
      const known = new Set(reading.map((s) => s.id));
      const fresh = p.sources.filter((s) => !known.has(s.id));
      setReading((r) => [...r, ...fresh]);
      setPicked((cur) => {
        const room = MAX - cur.length;
        const auto = p.selected.filter((id) => !cur.includes(id) && fresh.some((s) => s.id === id)).slice(0, Math.max(0, room));
        return [...cur, ...auto];
      });
      setInputs((x) => ({ ...x, [kind.origin]: "" }));
      setFiles((x) => ({ ...x, [kind.origin]: "" }));
    } catch (e) {
      setPreviewError((e as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < MAX ? [...cur, id] : cur));
  const remove = (id: string) => {
    setReading((r) => r.filter((s) => s.id !== id));
    setPicked((cur) => cur.filter((x) => x !== id));
  };

  const setThePaper = async () => {
    if (!chosen.length) return;
    setSubmit({ kind: "busy" });
    try {
      const { paperId, ownerToken } = await api.createPaper(title.trim() || "My 2026 reading", chosen);
      ownerTokens.save(paperId, ownerToken);
      navigate(`/p/${paperId}`);
    } catch (e) {
      const err = e as ApiError;
      setSubmit({ kind: "error", message: err.message, closed: err.code === "closed" });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    readFile(e.dataTransfer.files?.[0]);
  };

  return (
    <div className="wrap newp">
      <header className="page-head">
        <p className="eyebrow">Set my exam</p>
        <h1 className="display">Bring what you read this year.</h1>
        <p className="lede">
          Pick up to eight pieces. The board reads them, drafts questions from each one with the exact line it comes from, and strikes every question a model can answer without
          reading. You sit what's left.
        </p>
      </header>

      {closed && (
        <div className="notice closed" role="status">
          <div>
            The desk is closed for new papers this month; Netlify's exam stays open. Papers already set can still be sat, and you can still list your reading
            here: listing never calls a model.
            <div className="act">
              <Link className="link" href={`/p/${NETLIFY}`}>
                Sit Netlify's 2026 exam
              </Link>
            </div>
          </div>
        </div>
      )}

      <div className="newp-grid">
        <section className="importer panel" aria-label="Add your reading">
          <div className="tabs" role="tablist" aria-label="What you're bringing">
            {KINDS.map((k, i) => (
              <button
                key={k.origin}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${ids}-tab-${k.origin}`}
                aria-selected={i === tab}
                aria-controls={`${ids}-panel`}
                tabIndex={i === tab ? 0 : -1}
                className={i === tab ? "on" : ""}
                onClick={() => {
                  setTab(i);
                  setPreviewError(null);
                }}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {k.label}
                {reading.some((s) => s.origin === k.origin) && <span className="tab-n mono">{reading.filter((s) => s.origin === k.origin).length}</span>}
              </button>
            ))}
          </div>
          <div className="tabpanel" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${kind.origin}`}>
            <p className="hint">{kind.hint}</p>
            {kind.file ? (
              <label
                className={`drop ${drag ? "over" : ""} ${files[kind.origin] ? "has" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={onDrop}
              >
                <input ref={fileInput} type="file" accept={kind.file} className="sr" onChange={(e) => readFile(e.target.files?.[0])} />
                {files[kind.origin] ? (
                  <>
                    <b>{files[kind.origin]}</b>
                    <span className="mono muted">{thousands(content.length)} characters read · choose another</span>
                  </>
                ) : (
                  <>
                    <b>Drop {kind.fileName} here</b>
                    <span className="muted">or choose the file. It's read in your browser and sent only to set your paper.</span>
                  </>
                )}
              </label>
            ) : (
              <>
                <label className="sr" htmlFor={`${ids}-text`}>
                  {kind.label}
                </label>
                <textarea
                  id={`${ids}-text`}
                  className="field paste"
                  rows={8}
                  value={content}
                  placeholder={kind.placeholder}
                  onChange={(e) => setInputs((x) => ({ ...x, [kind.origin]: e.target.value }))}
                  spellCheck={false}
                />
              </>
            )}
            <div className="add-row">
              <button type="button" className="btn btn-s" disabled={!content.trim() || previewing} onClick={addToReading}>
                {previewing ? "Reading it…" : "Add to my reading"}
              </button>
              <span className="mono muted">No AI here: this only lists what's in it.</span>
            </div>
            {previewError && (
              <p className="notice" role="alert">
                {previewError}
              </p>
            )}
            {(notes[kind.origin] ?? []).length > 0 && (
              <ul className="pnotes" aria-live="polite">
                {notes[kind.origin].map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="reading" aria-labelledby={`${ids}-reading`}>
          <div className="reading-h">
            <h2 id={`${ids}-reading`}>Your reading</h2>
            <span className={`count mono ${picked.length === MAX ? "full" : ""}`} aria-live="polite">
              {picked.length} of {MAX} picked
            </span>
          </div>
          {reading.length === 0 ? (
            <div className="empty">
              <p>Nothing here yet. Paste links or drop an export, and the pieces show up here to pick from.</p>
              <ul aria-hidden="true">
                <li />
                <li />
                <li />
              </ul>
            </div>
          ) : (
            <ul className="srcs">
              {reading.map((s) => {
                const on = picked.includes(s.id);
                const full = !on && picked.length >= MAX;
                return (
                  <li key={s.id} className={`${on ? "on" : ""} ${full ? "full" : ""}`}>
                    <label>
                      <input type="checkbox" checked={on} disabled={full} onChange={() => toggle(s.id)} />
                      <span className="box" aria-hidden="true" />
                      <span className="src-t">
                        <span className="t">{s.title}</span>
                        {s.author && <span className="a"> · {s.author}</span>}
                        <span className="m mono">{metaOf(s)}</span>
                        {s.basis === "memory" && <span className="mem">Set from the examiner's knowledge of the book; Desk 26 can't check you read it.</span>}
                      </span>
                    </label>
                    <button type="button" className="rm" onClick={() => remove(s.id)} aria-label={`Remove ${s.title}`}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {picked.length >= MAX && reading.length > MAX && <p className="muted small">A paper reads up to eight pieces. Unpick one to swap another in.</p>}

          <div className="setbox">
            <label className="label" htmlFor={`${ids}-title`}>
              Paper title
            </label>
            <input id={`${ids}-title`} className="field" type="text" maxLength={120} placeholder="My 2026 reading" value={title} onChange={(e) => setTitle(e.target.value)} />
            <p className="privacy">If you share your paper, others see titles and sites, not your links.</p>
            <BudgetMeter state={budget} estimate={estimate} />
            {submit.kind === "error" && (
              <p className="notice" role="alert">
                {submit.closed ? "The desk is closed for new papers this month; Netlify's exam stays open." : submit.message}
              </p>
            )}
            <button type="button" className="btn btn-p set" disabled={!chosen.length || submit.kind === "busy" || closed} onClick={setThePaper}>
              {submit.kind === "busy" ? "Sending it to the board…" : chosen.length ? `Set the paper · ${chosen.length} ${chosen.length === 1 ? "piece" : "pieces"}` : "Set the paper"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
