/** Where a source came from. */
export type Origin = "links" | "notes" | "kindle" | "bookmarks" | "readwise" | "goodreads";

/**
 * What the board has to work with:
 * - `text`: we hold the words the reader read (notes, highlights)
 * - `url`: we fetch and read the page while setting the paper
 * - `memory`: only a title (Goodreads); questions come from the examiner's knowledge of the book
 */
export type Basis = "text" | "url" | "memory";

export interface SourceCandidate {
  id: string;
  origin: Origin;
  basis: Basis;
  title: string;
  author?: string;
  url?: string;
  /** The window of text the board will read (basis `text` only). */
  text?: string;
  /** Length of the full text before windowing. */
  chars: number;
  /** YYYY-MM-DD when the source has a date (added, highlighted, read). */
  date?: string;
  /** Number of highlights or notes behind a book source. */
  items?: number;
}

export interface Preview {
  origin: Origin;
  sources: SourceCandidate[];
  /** Ids picked by default when there are more than fit on one paper. */
  selected: string[];
  /** Plain remarks about what was kept or skipped, shown next to the list. */
  notes: string[];
}

export type QuestionKind = "recall" | "explain" | "apply";

export interface Draft {
  question: string;
  answerKey: string;
  quote: string;
  kind: QuestionKind;
}

/** `held`: a valid draft kept in reserve, blind-tested only if the paper would otherwise be too short. */
export type CandidateState = "drafted" | "rejectedShape" | "quoteMissing" | "struckBlind" | "accepted" | "dropped" | "held";

export interface Candidate extends Draft {
  id: string;
  sourceId: string;
  state: CandidateState;
  /** `read-checked` = the quote was found and a blind model couldn't answer it; `memory` = no text to check against. */
  check: "read-checked" | "memory";
  blindAnswer?: string;
  blindProbability?: number;
  reason?: string;
  /** The writer's two-part draft, when this question is its one-question rewrite. */
  repairedFrom?: string;
}

export interface PaperSource {
  id: string;
  origin: Origin;
  basis: Basis;
  title: string;
  author?: string;
  url?: string;
  /** Window of text the questions were set from. Never sent to clients. */
  text?: string;
  chars: number;
  status: "pending" | "read" | "unreadable" | "failed";
  reason?: string;
}

export interface PaperStats {
  sources: number;
  read: number;
  unreadable: number;
  drafted: number;
  rejectedShape: number;
  quoteMissing: number;
  struckBlind: number;
  accepted: number;
  dropped: number;
  selected: number;
  credits: number;
  /** Two-part drafts rewritten as one question (absent on papers set before rewrites). */
  repaired?: number;
  /** Valid drafts held in reserve and never needed. */
  held?: number;
}

export interface Paper {
  id: string;
  title: string;
  createdAt: number;
  finishedAt?: number;
  status: "setting" | "ready" | "failed";
  failure?: string;
  sources: PaperSource[];
  candidates: Candidate[];
  /** Candidate ids on the final paper, in paper order. */
  questionIds: string[];
  stats: PaperStats;
  estimateCredits: number;
  /** Stable public name, e.g. `netlify-2026`. */
  alias?: string;
  /** Hash of the token the creator got back; whoever holds it sees full links. */
  ownerHash?: string;
  /** Sources are public pages (the seeded Netlify paper), so everyone sees full links. */
  publicLinks?: boolean;
}

/** A question as a sitter sees it: no key, no quote. */
export interface PublicQuestion {
  id: string;
  n: number;
  sourceId: string;
  sourceTitle: string;
  kind: QuestionKind;
  question: string;
  check: Candidate["check"];
}

/**
 * What the board did with one drafted question, as anyone may see it once the paper is set.
 * Everything here was already in the paper's public event stream except a struck question's
 * line, which is only included where the viewer may see the source itself. Questions on the
 * paper never carry the blind answer or the line: either would give the answer away.
 */
export interface PublicDraft {
  id: string;
  sourceId: string;
  kind: QuestionKind;
  question: string;
  state: Exclude<CandidateState, "drafted">;
  onPaper: boolean;
  /** The blind examiner's chance of having stated the key fact; null when nothing was checked. */
  probability: number | null;
  blindAnswer?: string;
  quote?: string;
  reason?: string;
  /** Rewritten from a two-part draft into one question. */
  repaired?: boolean;
}

export interface PaperEventBase {
  seq: number;
  at: number;
}

export type PaperEventBody =
  | { type: "paper.started"; title: string; sources: number; estimateCredits: number }
  | { type: "source.read"; sourceId: string; title: string; chars: number; basis: Basis }
  | { type: "source.unreadable"; sourceId: string; title: string; site?: string; reason: string }
  | { type: "source.failed"; sourceId: string; title: string; reason: string; detail?: string }
  | { type: "question.drafted"; questionId: string; sourceId: string; kind: QuestionKind; question: string }
  | { type: "question.rejectedShape"; questionId: string; sourceId: string; reason: string; detail?: string }
  | { type: "question.repaired"; questionId: string; sourceId: string; question: string; reason: string }
  | { type: "question.held"; questionId: string; sourceId: string }
  | { type: "question.quoteMissing"; questionId: string; sourceId: string }
  | { type: "question.struckBlind"; questionId: string; sourceId: string; blindAnswer: string; probability: number }
  | { type: "question.accepted"; questionId: string; sourceId: string; probability: number | null; check: Candidate["check"] }
  | { type: "question.dropped"; questionId: string; sourceId: string; reason: string; detail?: string }
  | { type: "paper.ready"; questions: PublicQuestion[]; stats: PaperStats }
  | { type: "paper.failed"; reason: string; stats: PaperStats };

export type PaperEvent = PaperEventBase & PaperEventBody;

export type Verdict = "kept" | "partly" | "faded";

export interface Mark {
  questionId: string;
  verdict: Verdict;
  /** The marker's own top choice, before calibration (absent for "don't remember"). */
  choice?: Verdict;
  /** Probabilities per verdict from the marker; empty for "don't remember". */
  probabilities: Partial<Record<Verdict, number>>;
  confidence: number | null;
  /** The marker's yes/no checks behind the verdict (see marking.ts). */
  checks?: Record<string, number>;
  answer: string | null;
  dontRemember: boolean;
  at: number;
}

export interface Sitting {
  id: string;
  paperId: string;
  name: string;
  startedAt: number;
}

export interface TranscriptItem {
  questionId: string;
  n: number;
  question: string;
  kind: QuestionKind;
  sourceId: string;
  sourceTitle: string;
  site?: string;
  /** Only on papers whose sources are public pages. */
  url?: string;
  check: Candidate["check"];
  verdict: Verdict | "unanswered";
  probabilities: Partial<Record<Verdict, number>>;
  quote: string | null;
  answerKey: string;
  answer?: string | null;
}

export interface Transcript {
  id: string;
  paperId: string;
  paperTitle: string;
  name: string;
  startedAt: number;
  finishedAt: number;
  seconds: number;
  keptPct: number;
  counts: Record<Verdict | "unanswered", number>;
  perSource: { sourceId: string; title: string; site?: string; url?: string; score: number; of: number; pct: number }[];
  stuck: TranscriptItem[];
  faded: TranscriptItem[];
  items: TranscriptItem[];
  sharedAnswers: boolean;
}

export interface ClassStats {
  paperId: string;
  sittings: number;
  averageKeptPct: number | null;
  perQuestion: { questionId: string; n: number; question: string; answered: number; keptRate: number | null }[];
  hardest: string | null;
}
