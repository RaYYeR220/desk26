import { describe, expect, it } from "vitest";
import { calibratedVerdict, classStats, markAnswer, resitPick, transcriptFrom, type ClassRow } from "../server/marking.ts";
import { ScriptedBoard } from "../server/scripted.ts";
import type { Candidate, Mark, Paper, Sitting } from "../server/types.ts";

const cand = (id: string, sourceId: string, check: Candidate["check"] = "read-checked"): Candidate => ({
  id,
  sourceId,
  state: "accepted",
  check,
  question: `Question ${id}?`,
  answerKey: `key ${id}`,
  quote: check === "memory" ? "" : `The exact line for ${id}.`,
  kind: "recall",
  blindAnswer: "a guess",
  blindProbability: 0.1,
});

const paper: Paper = {
  id: "p1",
  title: "My 2026",
  createdAt: 0,
  status: "ready",
  sources: [
    { id: "s1", origin: "links", basis: "url", title: "Cache misses", url: "https://eng.example.com/cache", chars: 4000, status: "read", text: "secret source text" },
    { id: "s2", origin: "notes", basis: "text", title: "TIL Postgres", chars: 900, status: "read", text: "more secret text" },
    { id: "s3", origin: "goodreads", basis: "memory", title: "The Old Man and the Sea", chars: 0, status: "read" },
  ],
  candidates: [cand("q1", "s1"), cand("q2", "s1"), cand("q3", "s2"), cand("q4", "s3", "memory"), { ...cand("q5", "s2"), state: "struckBlind" }],
  questionIds: ["q1", "q2", "q3", "q4"],
  stats: { sources: 3, read: 3, unreadable: 0, drafted: 5, rejectedShape: 0, quoteMissing: 0, struckBlind: 1, accepted: 4, dropped: 0, selected: 4, credits: 0.3 },
  estimateCredits: 0.4,
};

const sitting: Sitting = { id: "sit-1", paperId: "p1", name: "Ada", startedAt: 1_000_000 };
const mark = (questionId: string, verdict: Mark["verdict"], answer: string | null = "my answer"): Mark => ({
  questionId,
  verdict,
  probabilities: { [verdict]: 0.8 },
  confidence: 0.7,
  answer,
  dontRemember: answer === null,
  at: 1_050_000,
});

describe("markAnswer", () => {
  it("marks with the board and returns verdict, probabilities and confidence", async () => {
    const board = new ScriptedBoard({ mark: () => ({ verdict: "partly", probabilities: { kept: 0.2, partly: 0.7, faded: 0.1 }, confidence: 0.66 }) });
    const r = await markAnswer(board, cand("q1", "s1"), "something close", { now: () => 5, timeoutMs: 1000 });
    expect(r.mark).toMatchObject({ questionId: "q1", verdict: "partly", choice: "partly", probabilities: { partly: 0.7 }, confidence: 0.66, answer: "something close", dontRemember: false, at: 5 });
    expect(r.usage).toMatchObject({ model: "scripted" });
  });

  it("keeps the marker's raw choice but downgrades an unsure kept", async () => {
    const board = new ScriptedBoard({ mark: () => ({ verdict: "kept", probabilities: { kept: 0.49, partly: 0.35, faded: 0.16 }, confidence: 0.24 }) });
    const r = await markAnswer(board, cand("q1", "s1"), "A few thousand?", { now: () => 5, timeoutMs: 1000 });
    expect(r.mark).toMatchObject({ verdict: "partly", choice: "kept" });
  });

  it("treats don't remember as faded without calling the board", async () => {
    const board = new ScriptedBoard();
    const r = await markAnswer(board, cand("q1", "s1"), null, { now: () => 5, timeoutMs: 1000 });
    expect(r.mark).toMatchObject({ verdict: "faded", dontRemember: true, answer: null, probabilities: {} });
    expect(r.usage).toBeUndefined();
    expect(board.calls.mark).toBe(0);
  });

  it("treats a blank answer as faded without a call too", async () => {
    const board = new ScriptedBoard();
    expect((await markAnswer(board, cand("q1", "s1"), "   ", { now: () => 5, timeoutMs: 1000 })).mark.verdict).toBe("faded");
    expect(board.calls.mark).toBe(0);
  });
});

describe("calibratedVerdict", () => {
  // Probabilities the real marker returned on a sample sitting.
  it.each([
    [{ kept: 0.73, partly: 0.03, faded: 0.24 }, "kept"],
    [{ kept: 0.78, partly: 0.03, faded: 0.19 }, "kept"],
    [{ kept: 0.52, partly: 0.47, faded: 0.01 }, "partly"],
    [{ kept: 0.53, partly: 0.47, faded: 0 }, "partly"],
    [{ kept: 0.49, partly: 0.35, faded: 0.16 }, "partly"],
    [{ kept: 0.2, partly: 0.25, faded: 0.55 }, "faded"],
    [{ kept: 0.02, partly: 0.26, faded: 0.72 }, "faded"],
  ] as const)("only calls %o kept when the marker is sure: %s", (p, want) => expect(calibratedVerdict(p, "kept")).toBe(want));

  it("falls back to the marker's own choice without probabilities", () => {
    expect(calibratedVerdict({}, "partly")).toBe("partly");
  });
});

describe("transcriptFrom", () => {
  const marks = [mark("q1", "kept"), mark("q2", "partly"), mark("q4", "faded", null)];

  it("scores kept as 1 and partly as 0.5 over every question on the paper", () => {
    const t = transcriptFrom(paper, sitting, marks, { id: "t1", finishedAt: 1_125_000, shareAnswers: false });
    expect(t.keptPct).toBe(38); // (1 + 0.5) / 4
    expect(t.counts).toEqual({ kept: 1, partly: 1, faded: 1, unanswered: 1 });
    expect(t.seconds).toBe(125);
    // a shareable transcript names a link's site, not the link
    expect(t.perSource).toEqual([
      { sourceId: "s1", title: "Cache misses", site: "eng.example.com", url: undefined, score: 1.5, of: 2, pct: 75 },
      { sourceId: "s2", title: "TIL Postgres", site: undefined, url: undefined, score: 0, of: 1, pct: 0 },
      { sourceId: "s3", title: "The Old Man and the Sea", site: undefined, url: undefined, score: 0, of: 1, pct: 0 },
    ]);
    expect(JSON.stringify(t)).not.toContain("https://");
    expect(transcriptFrom({ ...paper, publicLinks: true }, sitting, marks, { id: "t1", finishedAt: 1_125_000, shareAnswers: false }).perSource[0].url).toBe("https://eng.example.com/cache");
    expect(t.stuck.map((i) => i.questionId)).toEqual(["q1"]);
    expect(t.faded.map((i) => i.questionId)).toEqual(["q2", "q3", "q4"]);
    expect(t.faded[0].quote).toBe("The exact line for q2.");
    expect(t.faded[2].quote).toBeNull();
  });

  it("leaves the sitter's answers out unless they chose to share them, and never leaks source text", () => {
    const hidden = transcriptFrom(paper, sitting, marks, { id: "t1", finishedAt: 1_125_000, shareAnswers: false });
    expect(JSON.stringify(hidden)).not.toContain("my answer");
    expect(JSON.stringify(hidden)).not.toContain("secret");
    const shared = transcriptFrom(paper, sitting, marks, { id: "t1", finishedAt: 1_125_000, shareAnswers: true });
    expect(shared.items[0].answer).toBe("my answer");
    expect(shared.sharedAnswers).toBe(true);
  });
});

describe("classStats", () => {
  it("averages kept% and finds the hardest question", () => {
    const rows: ClassRow[] = [
      { sittingId: "a", keptPct: 50, verdicts: { q1: "kept", q2: "faded", q3: "kept", q4: "faded" }, at: 1 },
      { sittingId: "b", keptPct: 25, verdicts: { q1: "kept", q2: "faded", q3: "unanswered", q4: "partly" }, at: 2 },
    ];
    const s = classStats(paper, rows);
    expect(s.sittings).toBe(2);
    expect(s.averageKeptPct).toBe(38);
    expect(s.perQuestion.find((q) => q.questionId === "q1")).toMatchObject({ keptRate: 1, answered: 2 });
    expect(s.perQuestion.find((q) => q.questionId === "q4")).toMatchObject({ keptRate: 0.25 });
    expect(s.hardest).toBe("q2");
  });

  it("is empty but well-formed before anyone sits the paper", () => {
    expect(classStats(paper, [])).toMatchObject({ sittings: 0, averageKeptPct: null, hardest: null });
  });
});

describe("resitPick", () => {
  it("picks one faded question per day, the same all day", () => {
    const t = transcriptFrom(paper, sitting, [mark("q1", "kept")], { id: "t1", finishedAt: 1_125_000, shareAnswers: false });
    const a = resitPick(t, "2026-12-12");
    expect(a && ["q2", "q3", "q4"]).toContain(a!.questionId);
    expect(resitPick(t, "2026-12-12")!.questionId).toBe(a!.questionId);
    const days = new Set(["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"].map((d) => resitPick(t, d)!.questionId));
    expect(days.size).toBeGreaterThan(1);
  });

  it("has nothing to resit when everything stuck", () => {
    const t = transcriptFrom(paper, sitting, ["q1", "q2", "q3", "q4"].map((q) => mark(q, "kept")), { id: "t1", finishedAt: 1_125_000, shareAnswers: false });
    expect(resitPick(t, "2026-12-12")).toBeNull();
  });
});
