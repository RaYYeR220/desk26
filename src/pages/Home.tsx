import { useEffect, useState } from "react";
import { api, ownerTokens, type Budget, type Origin, type Preview } from "../api.ts";
import { navigate } from "../App.tsx";

const ORIGINS: { value: Origin; label: string; file?: string }[] = [
  { value: "links", label: "Links (paste URLs)" },
  { value: "notes", label: "Notes (paste text; blocks or # headings)" },
  { value: "kindle", label: "Kindle My Clippings.txt", file: ".txt" },
  { value: "bookmarks", label: "Browser bookmarks.html", file: ".html,.htm" },
  { value: "readwise", label: "Readwise CSV export", file: ".csv" },
  { value: "goodreads", label: "Goodreads library CSV", file: ".csv" },
];

export function BudgetMeter() {
  const [b, setB] = useState<Budget | null>(null);
  useEffect(() => {
    api.budget().then(setB, () => setB(null));
  }, []);
  if (!b) return null;
  return (
    <p className="muted">
      AI budget this month: {b.spentCredits.toFixed(2)} of {b.capCredits} credits.{" "}
      {b.open ? "The board is open." : b.markingOpen ? "Closed for new papers this month; existing papers can still be sat." : "Closed for the month."}
    </p>
  );
}

export function Home() {
  const [origin, setOrigin] = useState<Origin>("links");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("My 2026 reading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const spec = ORIGINS.find((o) => o.value === origin)!;

  const runPreview = async () => {
    setError(null);
    setBusy(true);
    try {
      const p = await api.preview(origin, content);
      setPreview(p);
      setPicked(new Set(p.selected));
    } catch (e) {
      setPreview(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setPaper = async () => {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const { paperId, ownerToken } = await api.createPaper(title, preview.sources.filter((s) => picked.has(s.id)));
      ownerTokens.save(paperId, ownerToken);
      navigate(`/p/${paperId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else if (next.size < 8) next.add(id);
    setPicked(next);
  };

  return (
    <>
      <BudgetMeter />
      <p>
        Or sit <a href="/p/netlify-2026">Netlify's 2026 paper</a>, set by the board from Netlify's own 2026 blog and changelog.
      </p>
      <fieldset>
        <legend>1. Bring your reading</legend>
        <p className="muted">If you share your paper, others see titles and sites, not your links.</p>
        <label>
          Source:{" "}
          <select
            value={origin}
            onChange={(e) => {
              setOrigin(e.target.value as Origin);
              setContent("");
              setPreview(null);
            }}
          >
            {ORIGINS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div>
          {spec.file ? (
            <input
              type="file"
              accept={spec.file}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                setContent(f ? await f.text() : "");
              }}
            />
          ) : (
            <textarea rows={8} value={content} onChange={(e) => setContent(e.target.value)} placeholder={origin === "links" ? "One link per line" : "Paste your notes"} />
          )}
        </div>
        <button disabled={busy || !content} onClick={runPreview}>
          Preview sources
        </button>
      </fieldset>

      {preview && (
        <fieldset>
          <legend>2. Pick up to 8</legend>
          {preview.notes.map((n) => (
            <p key={n} className="muted">
              {n}
            </p>
          ))}
          <ul>
            {preview.sources.map((s) => (
              <li key={s.id}>
                <label>
                  <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /> {s.title}
                  {s.author ? ` — ${s.author}` : ""} <span className="muted">({s.basis === "url" ? s.url : s.basis === "memory" ? "title only" : `${s.chars} chars`}{s.date ? `, ${s.date}` : ""})</span>
                </label>
              </li>
            ))}
          </ul>
          <label>
            Paper title: <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </label>{" "}
          <button disabled={busy || picked.size === 0} onClick={setPaper}>
            Set my paper ({picked.size} sources)
          </button>
        </fieldset>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}
