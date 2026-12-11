import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { clip, p2, plain, shortDate, spineTitle, thousands } from "../lib/format.ts";
import type { HeroRow, MonthCard } from "../lib/netlify.ts";
import { Glyph, Link, useLive, useMedia, useReducedMotion } from "./ui.tsx";
import "../styles/band.css";

/**
 * Twelve real Netlify posts, one per month of 2026. The cards whose piece is on the judges'
 * paper open and show what the board did with it: the questions it kept (with no hint of the
 * answer) and the ones it struck because a model answered them without reading.
 */

type Phase = 0 | 1 | 2 | 3 | 4; // hidden, question, blind attempt, verdict, the line
interface RowPlay {
  phase: Phase;
  words: number;
}
interface Play {
  cur: number;
  open: number | null;
  turned: boolean;
  rows: Record<string, RowPlay>;
  compact: string[];
  note: boolean;
  marked: number[];
}

const START: Play = { cur: 0, open: null, turned: false, rows: {}, compact: [], note: false, marked: [] };
const FINAL: RowPlay = { phase: 4, words: Number.POSITIVE_INFINITY };

class Cancelled extends Error {}

export function MonthBand({ cards, onSit }: { cards: MonthCard[]; onSit: (questionId?: string) => void }) {
  const reduced = useReducedMotion();
  const narrow = useMedia("(max-width: 760px)");
  const rootRef = useRef<HTMLDivElement>(null);
  const live = useLive(rootRef);
  const [play, setPlay] = useState<Play>(START);
  const [pinned, setPinned] = useState<number | null>(null);
  const [focusInside, setFocusInside] = useState(false);
  const [lap, setLap] = useState(0);
  const next = useRef(0);
  const toggles = useRef<(HTMLButtonElement | null)[]>([]);
  const firstPaper = cards.findIndex((c) => c.source);

  const active = live && !reduced && !narrow && pinned === null && !focusInside;

  // The open card's width in pixels, so its text is laid out once and revealed, not reflowed.
  const [wo, setWo] = useState(420);
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || narrow || !("ResizeObserver" in window)) return;
    const ro = new ResizeObserver(([e]) => {
      setWo(Math.round(Math.max(340, Math.min(540, e.contentRect.width * 0.33))));
      setTall(e.contentRect.height >= 350);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow]);
  // How much of a blind answer or a line fits under its question: two lines on short
  // screens, three on tall ones, always cut at a word.
  const fit = Math.floor((wo - 34) / 6.6) * (tall ? 3 : 2) - 4;
  const headMax = Math.floor((wo - 34) / 6.5);
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const wait = (ms: number) =>
      new Promise<void>((res, rej) => {
        if (stopped) return rej(new Cancelled());
        const t = setTimeout(() => {
          timers.delete(t);
          if (stopped) rej(new Cancelled());
          else res();
        }, ms);
        timers.add(t);
      });
    const setRow = (id: string, row: Partial<RowPlay>) =>
      setPlay((p) => ({ ...p, rows: { ...p.rows, [id]: { ...(p.rows[id] ?? { phase: 0, words: 0 }), ...row } } }));

    async function step(i: number, quick: boolean) {
      next.current = i;
      const card = cards[i];
      setPlay((p) => ({ ...p, cur: i, open: null, turned: false, compact: [], note: false, rows: {} }));
      if (!card.source) {
        await wait(quick ? 450 : 820);
        return;
      }
      setPlay((p) => ({ ...p, open: i }));
      await wait(quick ? 700 : 1350);
      setPlay((p) => ({ ...p, turned: true }));
      await wait(900);
      for (const [k, row] of card.rows.entries()) {
        if (k > 0) {
          const prev = card.rows[k - 1].id;
          setPlay((p) => ({ ...p, compact: [...p.compact, prev] }));
        }
        setRow(row.id, { phase: 1, words: 0 });
        await wait(380);
        setRow(row.id, { phase: 2 });
        if (row.state === "struckBlind" && row.blindAnswer) {
          const words = clip(plain(row.blindAnswer), fitRef.current).split(" ");
          const per = Math.min(70, 1300 / words.length);
          for (let w = 1; w <= words.length; w++) {
            setRow(row.id, { words: w });
            await wait(per);
          }
          await wait(260);
          setRow(row.id, { phase: 3 });
          await wait(1100);
          setRow(row.id, { phase: 4 });
          await wait(1900);
        } else {
          await wait(760);
          setRow(row.id, { phase: 3 });
          await wait(1150);
        }
      }
      if (card.dropped.length || card.alsoTitles.length) {
        setPlay((p) => ({ ...p, note: true }));
        await wait(1300);
      }
      await wait(900);
      setPlay((p) => ({ ...p, open: null, turned: false, marked: p.marked.includes(i) ? p.marked : [...p.marked, i] }));
      await wait(520);
    }

    (async () => {
      try {
        for (;;) {
          for (let i = next.current; i < cards.length; i++) await step(i, lap === 0 && i < firstPaper);
          next.current = 0;
          await wait(2400);
          setPlay((p) => ({ ...p, marked: [] }));
          await wait(600);
          setLap((n) => n + 1);
        }
      } catch (e) {
        if (!(e instanceof Cancelled)) throw e;
      }
    })();
    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
    };
    // lap only seeds the first pass; the loop keeps itself going
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, cards]);

  const pin = useCallback(
    (i: number | null) => {
      setPinned(i);
      if (i !== null) {
        next.current = (i + 1) % cards.length;
        setPlay((p) => ({ ...p, cur: i }));
      }
    },
    [cards.length],
  );

  // Resume the sequence a while after the visitor stops reading a card they opened.
  useEffect(() => {
    if (pinned === null || focusInside) return;
    const t = setTimeout(() => setPinned(null), 22000);
    return () => clearTimeout(t);
  }, [pinned, focusInside]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let to: number | null = null;
    if (e.key === "ArrowRight") to = Math.min(cards.length - 1, i + 1);
    else if (e.key === "ArrowLeft") to = Math.max(0, i - 1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = cards.length - 1;
    else if (e.key === "Escape") {
      pin(null);
      return;
    }
    if (to === null) return;
    e.preventDefault();
    pin(to);
    toggles.current[to]?.focus();
  };

  const staticView = reduced || narrow;
  const restCard = staticView && pinned === null ? firstPaper : null;
  const focusIndex = pinned ?? (staticView ? (restCard ?? 0) : play.cur);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState<number[]>([]);
  // On a phone the row opens on the first month that's on the paper, where the strikes are.
  useEffect(() => {
    const strip = scrollerRef.current;
    const card = strip?.querySelector<HTMLElement>(`[data-i="${firstPaper}"]`);
    if (narrow && strip && card && firstPaper > 0) strip.scrollLeft = card.offsetLeft - strip.offsetLeft - parseFloat(getComputedStyle(strip).paddingLeft);
  }, [narrow, firstPaper]);
  useEffect(() => {
    if (!narrow || !scrollerRef.current || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) {
          const i = Number((e.target as HTMLElement).dataset.i);
          if (e.isIntersecting) setInView((v) => (v.includes(i) ? v : [...v, i]));
        }
      },
      { root: scrollerRef.current, threshold: 0.6 },
    );
    scrollerRef.current.querySelectorAll("[data-i]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [narrow, cards]);

  if (narrow) {
    return (
      <div className="band-m" ref={rootRef}>
        <div className="pips" role="tablist" aria-label="Months">
          {cards.map((c) => (
            <button
              key={c.month}
              type="button"
              role="tab"
              aria-selected={inView.at(-1) === c.index}
              className={`${c.source ? "src" : ""} ${inView.at(-1) === c.index ? "cur" : ""}`}
              onClick={() => scrollerRef.current?.querySelector<HTMLElement>(`[data-i="${c.index}"]`)?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", inline: "start", block: "nearest" })}
              aria-label={`${c.mon}${c.source ? ", on the paper" : ""}`}
            >
              {c.mon[0]}
            </button>
          ))}
        </div>
        <div className="strip" ref={scrollerRef}>
          {cards.map((c) => (
            <article key={c.month} data-i={c.index} className={`mcard ${c.kind === "blog" ? "b" : "c"} ${c.source ? "is-src" : ""} ${inView.includes(c.index) ? "seen" : ""}`}>
              <div className="top">
                <span className="mo">{c.mon}</span>
                <span className="dy mono">{c.day}</span>
              </div>
              {c.source ? <Back card={c} rows={finalRows(c)} compact={[]} note onSit={onSit} final interactive /> : <Front card={c} />}
            </article>
          ))}
        </div>
      </div>
    );
  }

  const now = cards[focusIndex];
  return (
    <>
    <div className="cap">
      <span>One real piece from each month of Netlify's 2026. The cards that turn are on the judges' paper.</span>
      <span className="now mono" aria-hidden="true">
        <i />
        {now.mon} {Number(now.day)}
        {now.source ? " · on the paper" : ""}
      </span>
    </div>
    <div
      className="band"
      ref={rootRef}
      style={{ "--wo": `${wo}px` } as CSSProperties}
      role="group"
      aria-label="Twelve months of Netlify's 2026. Use the arrow keys to move between months."
      onFocus={() => setFocusInside(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocusInside(false);
      }}
    >
      {cards.map((c, i) => {
        const isPinned = pinned === i || restCard === i;
        const open = isPinned || (pinned === null && restCard === null && play.open === i);
        const turned = !!c.source && (isPinned || (open && play.turned));
        const rows = isPinned ? finalRows(c) : play.rows;
        const marked = staticView || play.marked.includes(i) || (pinned !== null && pinned !== i && !!c.source);
        const label = `${c.mon} ${Number(c.day)}: ${c.title}${c.source ? ", on the judges' paper" : ""}`;
        return (
          <article
            key={c.month}
            className={`mcard ${c.kind === "blog" ? "b" : "c"} ${c.source ? "is-src" : ""} ${i === focusIndex ? "cur" : ""} ${open ? "open" : ""} ${turned ? "turned" : ""} ${pinned === i ? "pinned" : ""}`}
            onClick={(e) => {
              // the header button toggles; elsewhere a click only opens, so reading a card never closes it
              if ((e.target as HTMLElement).closest("a, button")) return;
              if (pinned !== i) pin(i);
            }}
          >
            <h3 className="top">
              <button
                type="button"
                className="toggle"
                ref={(el) => {
                  toggles.current[i] = el;
                }}
                tabIndex={i === focusIndex ? 0 : -1}
                aria-expanded={open}
                aria-label={label}
                onClick={() => pin(pinned === i ? null : i)}
                onKeyDown={(e) => onKey(e, i)}
              >
                <span className="mo">{c.mon}</span>
                <span className="dy mono">{c.day}</span>
              </button>
            </h3>
            <div className="marks" aria-hidden="true">
              {marked && c.rows.map((r) => <Glyph key={r.id} kind={r.state === "accepted" ? "kept" : "struck"} label={false} />)}
            </div>
            <div className="fc">
              <div className="face spine" aria-hidden={open}>
                <div className="vt">{c.spine}</div>
              </div>
              <div className="face front" aria-hidden={!open || turned} inert={!open || turned}>
                <Front card={c} />
              </div>
              {c.source && (
                <div className="face back" aria-hidden={!turned} inert={!turned}>
                  {turned &&
                    (restCard === i ? (
                      // no motion: the card rests on the sequence's last frame
                      <Back card={c} rows={rows} compact={c.rows.slice(0, -1).map((r) => r.id)} note onSit={onSit} final={false} interactive={false} fit={fit} headMax={headMax} />
                    ) : (
                      <Back card={c} rows={rows} compact={pinned === i ? [] : play.compact} note={pinned === i || play.note} onSit={onSit} final={pinned === i} full={pinned === i} interactive={pinned === i} fit={fit} headMax={headMax} />
                    ))}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
    </>
  );
}

function finalRows(c: MonthCard): Record<string, RowPlay> {
  return Object.fromEntries(c.rows.map((r) => [r.id, FINAL]));
}

function Front({ card }: { card: MonthCard }) {
  const who = card.kind === "blog" ? `blog${card.author ? ` · ${card.author}` : ""}` : `changelog${card.tags?.length ? ` · ${card.tags.join(", ")}` : ""}`;
  return (
    <div className="front-in">
      <div className="kd mono">{who}</div>
      <p className="tl">{card.title}</p>
      {card.summary && <p className="sm">{clip(card.summary, 190)}</p>}
      <a className="go-read" href={card.url} target="_blank" rel="noopener noreferrer">
        Read it on netlify.com <span aria-hidden="true">↗</span>
      </a>
      <div className={`mc-on mono ${card.source ? "" : "off"}`}>
        <i aria-hidden="true" />
        {card.source ? `On the judges' paper · read ${thousands(card.source.chars)} chars` : `Not on the paper · one of ${card.count} pieces from ${card.mon}`}
      </div>
    </div>
  );
}

function Back({
  card,
  rows,
  compact,
  note,
  onSit,
  final,
  full = false,
  interactive,
  fit = 150,
  headMax,
}: {
  card: MonthCard;
  rows: Record<string, RowPlay>;
  compact: string[];
  note: boolean;
  onSit: (questionId?: string) => void;
  /** Every row in its end state (a card the visitor opened, or no motion). */
  final: boolean;
  /** Room to read: blind answers and lines are not shortened. */
  full?: boolean;
  /** Buttons to answer a question are shown. */
  interactive: boolean;
  /** Characters of a blind answer or a line that fit the card. */
  fit?: number;
  /** Characters that fit the card's one-line header; without it the header wraps. */
  headMax?: number;
}) {
  const kept = card.rows.filter((r) => r.state === "accepted");
  return (
    <div className="back-in">
      <div className="bh mono">
        {headMax ? clip(`${shortDate(card.date)} · ${card.spine}`, headMax) : `${shortDate(card.date)} · ${card.title}`}
      </div>
      <ol className="hrows">
        {card.rows.map((r) => (
          <HeroQuestion key={r.id} row={r} play={rows[r.id]} compact={compact.includes(r.id)} final={final} full={full} sit={interactive} fit={fit} onSit={onSit} />
        ))}
      </ol>
      {(card.dropped.length > 0 || card.alsoTitles.length > 0) && (
        <div className={`dn mono ${note ? "in" : ""}`}>
          {card.dropped.length > 0 && (
            <p>
              +{card.dropped.length} dropped before the blind test: {card.dropped.map((d) => d.why).join("; ")}
            </p>
          )}
          {card.alsoTitles.length > 0 && <p>+{card.alsoTitles.length} more from {card.mon} on the paper: {card.alsoTitles.map((t) => spineTitle(t, 40)).join(" · ")}</p>}
        </div>
      )}
      {interactive && kept.length === 0 && (
        <Link className="hsit" href="/p/netlify-2026#struck">
          See everything the board struck <span aria-hidden="true">→</span>
        </Link>
      )}
    </div>
  );
}

function HeroQuestion({
  row,
  play,
  compact,
  final,
  full,
  sit,
  fit,
  onSit,
}: {
  fit: number;
  row: HeroRow;
  play?: RowPlay;
  compact: boolean;
  final: boolean;
  full: boolean;
  sit: boolean;
  onSit: (questionId?: string) => void;
}) {
  const phase = play?.phase ?? 0;
  const struck = row.state === "struckBlind";
  const blind = row.blindAnswer ? (full ? plain(row.blindAnswer) : clip(plain(row.blindAnswer), fit)) : "";
  const words = blind.split(" ");
  const typed = play && Number.isFinite(play.words) ? words.slice(0, play.words).join(" ") : blind;
  const quote = row.quote ? (full ? plain(row.quote) : clip(plain(row.quote), fit)) : "";
  // An earlier row, folded to make room: its question on one line on short screens, two on tall ones.
  const compactFit = fit > 140 ? Math.floor((fit * 2) / 3) : Math.floor(fit / 2) - 8;
  const cls = [`hrow`, struck ? "struck" : "kept", `ph${phase}`, compact ? "compact" : "", final ? "final" : ""].join(" ");
  return (
    <li className={cls}>
      <div className="hcompact" aria-hidden="true">
        <Glyph kind={struck ? "struck" : "kept"} label={false} />
        <span className={struck ? "s" : ""}>{clip(row.question, compactFit)}</span>
      </div>
      <div className="hk mono">{struck ? `${row.kind} · drafted, then tried blind` : `${row.kind} · question ${row.n} on the paper`}</div>
      <p className="hq">
        <span>{row.question}</span>
      </p>
      {struck ? (
        <>
          <div className="hswap">
            {(!final ? phase < 4 : true) && (
              <p className="hb">
                <em className="mono">gpt-6-luna, without the text</em>“{typed}
                {phase >= 3 || final ? "”" : ""}
              </p>
            )}
            {quote && (final || phase >= 4) && (
              <blockquote className="hquote">
                <em className="mono">the line it came from</em>“{quote}”
              </blockquote>
            )}
          </div>
          <div className="hv mono">
            <Glyph kind="struck" label={false} />
            struck · answered without reading · p {p2(row.probability)}
          </div>
        </>
      ) : (
        <>
          <span className="probe" aria-hidden="true" />
          <div className="hv mono">
            <Glyph kind="kept" label={false} />
            kept · the blind examiner missed it without reading{row.probability !== null ? ` · p ${p2(row.probability)}` : ""}
          </div>
          {sit && (
            <button type="button" className="hsit" onClick={() => onSit(row.id)}>
              Answer it in Netlify's exam <span aria-hidden="true">→</span>
            </button>
          )}
        </>
      )}
    </li>
  );
}
