import { describe, expect, it } from "vitest";
import type { PaperEvent, PublicPaper } from "../src/api.ts";
import { applyEvent, boardFromPaper, droppedReason, emptyBoard, paceFor } from "../src/lib/board.ts";
import { clip, credits, duration, keptScore, shortDate, spineTitle } from "../src/lib/format.ts";
import { highlightSpan, splitQuote } from "../src/lib/highlight.ts";
import { isNetlify, monthCards, nothingKept, showcaseStrike, snapshot } from "../src/lib/netlify.ts";
import { match } from "../src/router.ts";

describe("routes", () => {
  it("gives every screen its own URL and everything else the 404", () => {
    expect(match("/")).toEqual({ name: "landing" });
    expect(match("/new/")).toEqual({ name: "new" });
    expect(match("/p/netlify-2026")).toEqual({ name: "paper", id: "netlify-2026" });
    expect(match("/s/abc_DEF-123", "?q=q7")).toEqual({ name: "sitting", sid: "abc_DEF-123", start: "q7" });
    expect(match("/s/abc", "?q=<x>")).toEqual({ name: "sitting", sid: "abc", start: undefined });
    expect(match("/t/xyz")).toEqual({ name: "transcript", tid: "xyz" });
    expect(match("/p/")).toEqual({ name: "notfound" });
    expect(match("/p/a/b")).toEqual({ name: "notfound" });
    expect(match("/api/health")).toEqual({ name: "notfound" });
    expect(match("/p/%3Cscript%3E")).toEqual({ name: "notfound" });
  });
});

describe("formatting", () => {
  it("never cuts a word in half", () => {
    const s = "Momentum often stalls around the 80% mark: the initial build comes together quickly, but polishing takes longer.";
    const out = clip(s, 70);
    expect(out.length).toBeLessThanOrEqual(71);
    expect(out.endsWith("…")).toBe(true);
    expect(s.startsWith(out.slice(0, -1))).toBe(true);
    expect(s.charAt(out.length - 1)).toMatch(/[\s,:]/);
    expect(clip("short enough", 70)).toBe("short enough");
  });

  it("counts partly as a half", () => {
    expect(keptScore({ kept: 4, partly: 3 })).toBe("5½");
    expect(keptScore({ kept: 0, partly: 1 })).toBe("½");
    expect(keptScore({ kept: 6, partly: 2 })).toBe("7");
  });

  it("formats dates, credits, durations and spines", () => {
    expect(shortDate("2026-03-18")).toBe("Mar 18");
    expect(shortDate("2026-11-02", true)).toBe("Nov 2, 2026");
    expect(shortDate(undefined)).toBe("");
    expect(credits(0.6792)).toBe("0.68");
    expect(credits(0.0086)).toBe("0.009");
    expect(duration(42)).toBe("42 s");
    expect(duration(492)).toBe("8 min 12 s");
    expect(spineTitle("Netlify Database is now available: from provisioning to integrated Postgres")).toBe("Netlify Database is now available");
    expect(spineTitle("Delighting 100 million builders")).toBe("Delighting 100 million builders");
  });
});

describe("the line you forgot", () => {
  it("highlights the stretch of the quote that carries the answer", () => {
    const quote = "Netlify Server makes Netlify a full-stack platform for front ends, back ends and databases. More than 10,000 servers are already running on it.";
    const [before, mark, after] = splitQuote(quote, "More than 10,000.");
    expect(mark).toBe("More than 10,000");
    expect(before + mark + after).toBe(quote);
    expect(splitQuote("The beta currently runs on gpt-6-luna.", "gpt-6-luna")[1]).toBe("gpt-6-luna");
    // never ends on a filler word
    const long = "An instance is a long-lived process that handles many requests, so a single instance absorbs a burst.";
    expect(splitQuote(long, "A long-lived process handling many requests at once, so a")[1]).toBe("a long-lived process that handles many requests");
  });

  it("marks nothing when the key shares nothing specific with the quote", () => {
    expect(highlightSpan("The cache was rebuilt over a weekend.", "Because of the marketing parameter")).toBeNull();
    expect(highlightSpan("Anything at all.", "")).toBeNull();
  });
});

const ev = (seq: number, body: Record<string, unknown>) => ({ seq, at: seq, ...body }) as unknown as PaperEvent;

describe("the board, live", () => {
  const paper = {
    estimateCredits: 0.3,
    sources: [
      { id: "s1", origin: "links", basis: "url", title: "example.com/a", site: "example.com", chars: 0, status: "pending" },
      { id: "s2", origin: "notes", basis: "text", title: "Cache notes", chars: 900, status: "pending" },
    ],
  } as unknown as PublicPaper;

  const events = [
    ev(1, { type: "paper.started", title: "Mine", sources: 2, estimateCredits: 0.31 }),
    ev(2, { type: "source.read", sourceId: "s1", title: "A readable essay", chars: 4400, basis: "url" }),
    ev(3, { type: "question.drafted", questionId: "q1", sourceId: "s1", kind: "recall", question: "How many keys?" }),
    ev(4, { type: "question.drafted", questionId: "q2", sourceId: "s1", kind: "explain", question: "What changed and why?" }),
    ev(5, { type: "question.rejectedShape", questionId: "q2", sourceId: "s1", reason: 'joins two questions with "and"' }),
    ev(6, { type: "question.struckBlind", questionId: "q1", sourceId: "s1", blindAnswer: "About 1,400.", probability: 0.92 }),
    ev(7, { type: "source.unreadable", sourceId: "s2", title: "Cache notes", reason: "paywall" }),
  ];

  it("builds each card from its events and counts honestly", () => {
    const b = events.reduce(applyEvent, emptyBoard(paper));
    expect(b.estimate).toBe(0.31);
    expect(b.sources[0]).toMatchObject({ status: "read", title: "A readable essay", chars: 4400 });
    expect(b.sources[0].rows.map((r) => r.state)).toEqual(["struckBlind", "rejectedShape"]);
    expect(b.sources[0].rows[0]).toMatchObject({ blindAnswer: "About 1,400.", probability: 0.92 });
    expect(b.sources[1]).toMatchObject({ status: "unreadable", reason: "paywall" });
    expect(b.counts).toEqual({ read: 2, drafted: 2, dropped: 1, struck: 1, kept: 0 });
    expect(b.focus).toBe("s2");
    expect(droppedReason(b.sources[0].rows[1])).toBe("asked two things at once");
  });

  it("shows a rewritten question and a held one", () => {
    const more = [
      ...events,
      ev(8, { type: "question.drafted", questionId: "q3", sourceId: "s1", kind: "recall", question: "What changed, and when?" }),
      ev(9, { type: "question.repaired", questionId: "q3", sourceId: "s1", question: "What changed?", reason: 'joins two questions with "and"' }),
      ev(10, { type: "question.held", questionId: "q3", sourceId: "s1" }),
    ];
    const b = more.reduce(applyEvent, emptyBoard(paper));
    expect(b.sources[0].rows[2]).toMatchObject({ question: "What changed?", repaired: true, state: "held" });
    expect(b.counts.dropped).toBe(1);
  });

  it("ignores events it has already seen, so a reconnect can replay safely", () => {
    const once = events.reduce(applyEvent, emptyBoard(paper));
    const twice = events.reduce(applyEvent, once);
    expect(twice).toBe(once);
  });

  it("lingers on strikes and catches up quickly on a backlog", () => {
    expect(paceFor(events[5], 0)).toBeGreaterThan(paceFor(events[2], 0));
    expect(paceFor(events[5], 30)).toBeLessThan(paceFor(events[5], 0) / 3);
  });
});

describe("Netlify's 2026 paper on the landing", () => {
  const paper = snapshot.paper;

  it("comes from the real paper: 16 drafted, 5 struck, 8 on the paper", () => {
    expect(isNetlify(paper)).toBe(true);
    expect(paper.stats).toMatchObject({ drafted: 16, struckBlind: 5, selected: 8 });
    expect(boardFromPaper(paper).counts).toMatchObject({ drafted: 16, struck: 5, kept: 8, dropped: 3 });
  });

  it("never carries the answer to a question on the paper", () => {
    const text = JSON.stringify(snapshot);
    expect(text).not.toMatch(/answerKey/);
    for (const d of paper.drafts.filter((x) => x.onPaper)) {
      expect(d.quote).toBeUndefined();
      expect(d.blindAnswer).toBeUndefined();
    }
    const cards = monthCards(paper);
    expect(cards).toHaveLength(12);
    for (const r of cards.flatMap((c) => c.rows).filter((x) => x.state === "accepted")) {
      expect(r.blindAnswer).toBeUndefined();
      expect(r.quote).toBeUndefined();
    }
    // even if a paper response ever carried more, the cards drop it
    const leaky = { ...paper, drafts: paper.drafts.map((d) => ({ ...d, blindAnswer: "leak", quote: "leak" })) };
    expect(JSON.stringify(monthCards(leaky).flatMap((c) => c.rows.filter((r) => r.state === "accepted")))).not.toContain("leak");
  });

  it("shows struck questions in full, with the line they came from", () => {
    const struck = monthCards(paper).flatMap((c) => c.rows).filter((r) => r.state === "struckBlind");
    expect(struck.length).toBeGreaterThan(0);
    for (const r of struck) {
      expect(r.blindAnswer).toBeTruthy();
      expect(r.quote).toBeTruthy();
    }
    expect(showcaseStrike(paper)?.probability).toBe(1);
  });

  it("puts one month per card and the paper's pieces on their own months", () => {
    const cards = monthCards(paper);
    expect(cards.map((c) => c.mon)).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(cards.filter((c) => c.source).map((c) => c.mon)).toEqual(["Mar", "Apr", "Aug", "Oct", "Nov", "Dec"]);
    expect(cards[10].alsoTitles).toHaveLength(2);
  });

  it("says a source kept nothing only when the paper shows it", () => {
    const empty = nothingKept(paper)!;
    expect(empty.titles).toEqual(["Inside the new Netlify", "Delighting 100 million builders"]);
    expect(empty.struck).toBe(3);
    expect(empty.dropped).toEqual(["asked two things at once"]);
  });
});
