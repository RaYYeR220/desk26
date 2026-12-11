import type { Board, MarkResult, WriterInput } from "./board.ts";
import type { Usage } from "./budget.ts";
import type { Draft, Verdict } from "./types.ts";

type Step<A, R> = (arg: A) => R | Promise<R>;

export interface Script {
  draft?: Step<WriterInput, Draft[]>;
  blind?: Step<string, string>;
  judge?: Step<{ question: string; answerKey: string; blindAnswer: string }, number>;
  rewrite?: Step<{ question: string; answerKey: string; quote: string }, { question: string; answerKey: string }>;
  mark?: Step<{ question: string; answerKey: string; quote: string | null; answer: string }, Omit<MarkResult, "usage">>;
}

const usage = (inTok: number, outTok: number): Usage => ({ model: "scripted", inTok, outTok });

const sentences = (text: string) =>
  text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 300);

const words = (s: string) => new Set(s.toLowerCase().match(/\p{L}{3,}/gu) ?? []);

/** Word overlap with the key: crude, but deterministic and good enough to exercise marking offline. */
export function overlapVerdict(answer: string, key: string): Omit<MarkResult, "usage"> {
  const k = words(key);
  const a = words(answer);
  const hit = [...k].filter((w) => a.has(w)).length / Math.max(1, k.size);
  const verdict: Verdict = hit >= 0.5 ? "kept" : hit >= 0.2 ? "partly" : "faded";
  const p = { kept: verdict === "kept" ? 0.8 : 0.1, partly: verdict === "partly" ? 0.8 : 0.1, faded: verdict === "faded" ? 0.8 : 0.1 };
  return { verdict, probabilities: p, confidence: 0.8 };
}

/**
 * A board with no models behind it. By default it quotes real sentences from the source,
 * answers blind with a shrug and marks by word overlap; tests override any step.
 */
export class ScriptedBoard implements Board {
  calls = { draft: 0, blind: 0, judge: 0, mark: 0, rewrite: 0 };
  private script: Script;

  constructor(script: Script = {}) {
    this.script = script;
  }

  async draft(input: WriterInput, signal: AbortSignal) {
    this.calls.draft++;
    signal.throwIfAborted();
    const drafts = this.script.draft ? await this.script.draft(input) : defaultDrafts(input);
    return { drafts, usage: usage(1500 + Math.ceil((input.text?.length ?? 0) / 4), 380) };
  }

  async answerBlind(question: string, signal: AbortSignal) {
    this.calls.blind++;
    signal.throwIfAborted();
    const answer = this.script.blind ? await this.script.blind(question) : "Probably something about making things simpler and faster.";
    return { answer, usage: usage(120, 60) };
  }

  async judgeBlind(x: { question: string; answerKey: string; blindAnswer: string }, signal: AbortSignal) {
    this.calls.judge++;
    signal.throwIfAborted();
    const probability = this.script.judge ? await this.script.judge(x) : x.blindAnswer.toLowerCase().includes(x.answerKey.toLowerCase().slice(0, 20)) ? 0.9 : 0.12;
    return { probability, usage: usage(230, 0) };
  }

  async rewrite(x: { question: string; answerKey: string; quote: string }, signal: AbortSignal) {
    this.calls.rewrite++;
    signal.throwIfAborted();
    // Offline: keep the first half of the joined question.
    const r = this.script.rewrite ? await this.script.rewrite(x) : { question: `${x.question.split(/,?\s+and\s+/i)[0].replace(/\?$/, "")}?`, answerKey: x.answerKey };
    return { ...r, usage: usage(200, 40) };
  }

  async mark(x: { question: string; answerKey: string; quote: string | null; answer: string }, signal: AbortSignal): Promise<MarkResult> {
    this.calls.mark++;
    signal.throwIfAborted();
    const r = this.script.mark ? await this.script.mark(x) : overlapVerdict(x.answer, x.answerKey);
    return { ...r, usage: usage(300, 0) };
  }
}

function defaultDrafts(input: WriterInput): Draft[] {
  if (input.basis === "memory") {
    return [
      { question: `In ${input.title}, what is the turning point the book builds towards?`, answerKey: "The examiner's recollection of the book's turning point.", quote: "", kind: "recall" },
    ];
  }
  const s = sentences(input.text ?? "");
  return s.slice(0, input.count).map((line, i) => {
    const lead = line.split(/\s+/).slice(0, 5).join(" ");
    return {
      question: `What does the piece go on to say after "${lead}…"?`,
      answerKey: line,
      quote: line,
      kind: i === 0 ? "recall" : "explain",
    };
  });
}
