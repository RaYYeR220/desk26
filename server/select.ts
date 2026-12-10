import type { Candidate } from "./types.ts";

export const MAX_QUESTIONS = 8;

/** Read-checked questions before memory ones, then the ones a blind model came furthest from answering. */
function rank(a: Candidate, b: Candidate): number {
  const ca = a.check === "read-checked" ? 0 : 1;
  const cb = b.check === "read-checked" ? 0 : 1;
  if (ca !== cb) return ca - cb;
  return (a.blindProbability ?? 0.5) - (b.blindProbability ?? 0.5);
}

/**
 * The final paper: at most one question per source first, so the paper covers as much of
 * the reading as it can, then the best of the rest. Returned in paper order (by source,
 * then as drafted).
 */
export function selectQuestions(candidates: Candidate[], sourceOrder: string[], max = MAX_QUESTIONS): string[] {
  const accepted = candidates.filter((c) => c.state === "accepted");
  const order = new Map(accepted.map((c, i) => [c.id, i]));
  const bySource = new Map<string, Candidate[]>();
  for (const c of accepted) bySource.set(c.sourceId, [...(bySource.get(c.sourceId) ?? []), c]);
  for (const list of bySource.values()) list.sort((a, b) => rank(a, b) || order.get(a.id)! - order.get(b.id)!);

  const firsts = [...bySource.values()].map((l) => l[0]).sort((a, b) => rank(a, b) || order.get(a.id)! - order.get(b.id)!);
  const picked = new Set(firsts.slice(0, max).map((c) => c.id));
  const rest = accepted.filter((c) => !picked.has(c.id)).sort((a, b) => rank(a, b) || order.get(a.id)! - order.get(b.id)!);
  for (const c of rest) {
    if (picked.size >= max) break;
    picked.add(c.id);
  }

  const sourceIndex = new Map(sourceOrder.map((s, i) => [s, i]));
  return accepted
    .filter((c) => picked.has(c.id))
    .sort((a, b) => (sourceIndex.get(a.sourceId) ?? 99) - (sourceIndex.get(b.sourceId) ?? 99) || order.get(a.id)! - order.get(b.id)!)
    .map((c) => c.id);
}
