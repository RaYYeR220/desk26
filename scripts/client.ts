// A tiny client for the Desk 26 API, shared by the smoke and seed scripts.

import type { PaperEvent } from "../server/types.ts";

export function client(base: string, headers: Record<string, string> = {}) {
  const root = base.replace(/\/$/, "");
  const call = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${root}/api${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  };

  /** Follows a paper's event stream to the end, reconnecting from the last event if the stream drops. */
  const follow = async (paperId: string, onEvent: (e: PaperEvent) => void): Promise<PaperEvent> => {
    let after = 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      const res = await fetch(`${root}/api/papers/${paperId}/events?after=${after}`, { headers });
      if (!res.ok || !res.body) throw new Error(`events -> ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const type = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (!type || !data || type === "ping") continue;
          const e = JSON.parse(data) as PaperEvent;
          after = Math.max(after, e.seq);
          onEvent(e);
          if (e.type === "paper.ready" || e.type === "paper.failed") return e;
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("the event stream never finished");
  };

  return { call, follow };
}

export function describeEvent(e: PaperEvent): string {
  switch (e.type) {
    case "paper.started":
      return `started: ${e.sources} sources, estimate ${e.estimateCredits} cr`;
    case "source.read":
      return `read ${e.sourceId} "${e.title}" (${e.chars} chars)`;
    case "source.unreadable":
      return `UNREADABLE ${e.sourceId} ${e.site ?? e.title}: ${e.reason}`;
    case "source.failed":
      return `FAILED ${e.sourceId}: ${e.reason} ${e.detail ?? ""}`;
    case "question.drafted":
      return `drafted ${e.questionId} [${e.kind}] ${e.question}`;
    case "question.rejectedShape":
      return `  two-part, rejected ${e.questionId}: ${e.reason}`;
    case "question.repaired":
      return `  rewritten ${e.questionId} as one question: ${e.question}`;
    case "question.held":
      return `  held in reserve ${e.questionId}`;
    case "question.quoteMissing":
      return `  quote missing ${e.questionId}`;
    case "question.struckBlind":
      return `  STRUCK ${e.questionId} p=${e.probability.toFixed(2)} blind: ${e.blindAnswer}`;
    case "question.accepted":
      return `  accepted ${e.questionId} p=${e.probability === null ? "n/a" : e.probability.toFixed(2)}`;
    case "question.dropped":
      return `  dropped ${e.questionId}: ${e.reason} ${e.detail ?? ""}`;
    case "paper.ready":
      return `READY ${JSON.stringify(e.stats)}`;
    case "paper.failed":
      return `FAILED ${e.reason} ${JSON.stringify(e.stats)}`;
  }
}
