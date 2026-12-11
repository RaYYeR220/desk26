// Runs the main flow against a running Desk 26: preview links, set a paper while watching
// the board's events, sit it (one written answer, one "don't remember"), finish, and read
// back the public transcript and class stats.
//
//   node scripts/smoke.ts <baseUrl> [url ...]
//   node scripts/smoke.ts http://localhost:8891
//
// With no URLs it sets the paper from pasted notes, which works offline.

import { client, describeEvent } from "./client.ts";

const [base = "http://localhost:8891", ...urls] = process.argv.slice(2);
const { call, follow } = client(base);

const NOTES = `# Edge caching
For most of last year our edge cache hit rate sat at 61 percent. The culprit was a single query parameter that marketing appended to every internal link, so the same page was stored under 1,400 different keys. Normalising the cache key at the edge raised the hit rate to 83 percent within a week.

# Bloom filters
A Bloom filter can say "definitely not in the set" or "maybe in the set", never "definitely in the set". With ten bits per element and seven hash functions the false positive rate is under one percent.

# The Lindy effect
For things that don't perish, like books and ideas, every extra year of survival implies a longer remaining life expectancy. A book in print for forty years can be expected to stay in print for about forty more.`;

async function main() {
  console.log("health", await call("GET", "/health"));
  console.log("budget before", await call("GET", "/budget"));

  const preview = urls.length ? await call("POST", "/sources/preview", { origin: "links", content: urls.join("\n") }) : await call("POST", "/sources/preview", { origin: "notes", content: NOTES });
  console.log(`preview: ${preview.sources.length} sources; ${preview.notes.join(" ")}`);
  const picked = preview.sources.filter((s: { id: string }) => preview.selected.includes(s.id));

  const t0 = Date.now();
  const { paperId, estimateCredits } = await call("POST", "/papers", { title: "Smoke test paper", sources: picked });
  console.log(`paper ${paperId}, estimate ${estimateCredits} credits`);
  const last = await follow(paperId, (e) => console.log(`  ${String(e.seq).padStart(3)} ${describeEvent(e)}`));
  console.log(`set in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (last.type !== "paper.ready") process.exit(1);

  const { sittingId, paper } = await call("POST", `/papers/${paperId}/sittings`, { name: "Smoke" });
  const [q1, q2] = paper.questions;
  const m1 = await call("POST", `/sittings/${sittingId}/answers`, { questionId: q1.id, answer: "I think it was about making things faster, but I don't recall the specifics." });
  console.log(`q1 ${q1.question}\n   -> ${m1.verdict} ${JSON.stringify(m1.probabilities)} | quote: ${m1.quote}`);
  if (q2) {
    const m2 = await call("POST", `/sittings/${sittingId}/answers`, { questionId: q2.id, answer: "dont_remember" });
    console.log(`q2 ${q2.question}\n   -> ${m2.verdict} (don't remember)`);
  }
  const t = await call("POST", `/sittings/${sittingId}/finish`, { shareAnswers: false });
  console.log(`transcript ${t.id}: kept ${t.keptPct}%`, t.counts);
  const pub = await call("GET", `/transcripts/${t.id}`);
  console.log(`public transcript has answers: ${pub.items.some((i: { answer?: string }) => i.answer !== undefined)}`);
  console.log("class", await call("GET", `/papers/${paperId}/class`));
  console.log("budget after", await call("GET", "/budget"));
  console.log(`\n${base.replace(/\/$/, "")}/p/${paperId}\n${base.replace(/\/$/, "")}/t/${t.id}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
