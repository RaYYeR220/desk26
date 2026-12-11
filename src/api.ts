import type { ClassStats, Origin, PaperEvent, PaperStats, Preview, PublicQuestion, SourceCandidate, Transcript, Verdict } from "../server/types.ts";

export type { ClassStats, Origin, PaperEvent, Preview, PublicQuestion, SourceCandidate, Transcript, Verdict };

export interface Budget {
  spentCredits: number;
  capCredits: number;
  open: boolean;
  markingOpen: boolean;
}

export interface PublicPaper {
  id: string;
  alias?: string;
  title: string;
  status: "setting" | "ready" | "failed";
  failure?: string;
  createdAt: number;
  finishedAt?: number;
  sources: { id: string; origin: Origin; basis: string; title: string; author?: string; site?: string; url?: string; chars: number; status: string; reason?: string }[];
  questions: PublicQuestion[];
  stats: PaperStats;
  estimateCredits: number;
  memoryNote?: string;
  linksShown: boolean;
}

export interface Revealed {
  questionId: string;
  verdict: Verdict;
  /** The marker's own top choice before Desk 26 asks it to be sure. */
  choice: Verdict | null;
  probabilities: Partial<Record<Verdict, number>>;
  confidence: number | null;
  dontRemember: boolean;
  answer: string | null;
  answerKey: string;
  quote: string | null;
  check: "read-checked" | "memory";
  sourceTitle: string;
  site?: string;
  url?: string;
  blindAnswer: string | null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The token that shows a paper's full links, kept only in the browser that set the paper. */
export const ownerTokens = {
  save(paperId: string, token: string) {
    localStorage.setItem(`desk26.owner.${paperId}`, token);
  },
  get(paperId: string | undefined): string | null {
    return paperId ? localStorage.getItem(`desk26.owner.${paperId}`) : null;
  },
};

async function call<T>(method: string, path: string, body?: unknown, paperId?: string): Promise<T> {
  const owner = ownerTokens.get(paperId);
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(owner ? { "x-desk26-owner": owner } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.error ?? "error", json.message ?? `Request failed (${res.status})`);
  return json as T;
}

export const api = {
  budget: () => call<Budget>("GET", "/budget"),
  preview: (origin: Origin, content: string) => call<Preview>("POST", "/sources/preview", { origin, content }),
  createPaper: (title: string, sources: SourceCandidate[]) =>
    call<{ paperId: string; ownerToken: string; estimateCredits: number }>("POST", "/papers", {
      title,
      sources: sources.map((s) => ({ origin: s.origin, basis: s.basis, title: s.title, author: s.author, url: s.url, text: s.text, chars: s.chars })),
    }),
  paper: (id: string) => call<PublicPaper>("GET", `/papers/${id}`, undefined, id),
  classStats: (id: string) => call<ClassStats>("GET", `/papers/${id}/class`),
  sit: (paperId: string, name: string) => call<{ sittingId: string; paper: PublicPaper }>("POST", `/papers/${paperId}/sittings`, { name }, paperId),
  sitting: (sid: string, paperId?: string) => call<{ sitting: { id: string; paperId: string; name: string; startedAt: number }; paper: PublicPaper; marks: Revealed[]; transcriptId: string | null }>("GET", `/sittings/${sid}`, undefined, paperId),
  answer: (sid: string, questionId: string, answer: string | null, paperId?: string) =>
    call<Revealed>("POST", `/sittings/${sid}/answers`, answer === null ? { questionId, answer: "dont_remember" } : { questionId, answer }, paperId),
  finish: (sid: string, shareAnswers: boolean) => call<Transcript>("POST", `/sittings/${sid}/finish`, { shareAnswers }),
  transcript: (tid: string) => call<Transcript>("GET", `/transcripts/${tid}`),
  resit: (sid: string) => call<{ day: string; question: { id: string; question: string; kind: string; sourceTitle: string } | null; result?: Revealed | null; message?: string }>("GET", `/sittings/${sid}/resit`),
  answerResit: (sid: string, answer: string | null) => call<Revealed>("POST", `/sittings/${sid}/resit`, answer === null ? { dontRemember: true } : { answer }),
};

/** Sittings this browser started, so a transcript can offer its morning resit. */
export const mySittings = {
  remember(tid: string, sid: string) {
    const all = JSON.parse(localStorage.getItem("desk26.sittings") ?? "{}");
    all[tid] = sid;
    localStorage.setItem("desk26.sittings", JSON.stringify(all));
  },
  forTranscript(tid: string): string | null {
    return JSON.parse(localStorage.getItem("desk26.sittings") ?? "{}")[tid] ?? null;
  },
};
