import { describe, expect, it } from "vitest";
import { createApp, type AppDeps } from "../server/app.ts";
import { MemoryKV } from "../server/kv.ts";
import { ScriptedBoard, type Script } from "../server/scripted.ts";

const NOTE = (topic: string) =>
  `${topic} notes. The first thing to remember is that the ${topic} cache held 1,400 copies of one page. ` +
  `The second thing to remember is that the ${topic} fix took one afternoon and saved 900 dollars a month.`;

const SEED = "s".repeat(32);

function setup(over: Partial<AppDeps> = {}, script: Script = {}) {
  const kv = new MemoryKV();
  const jobs: Promise<unknown>[] = [];
  let ip = "203.0.113.7";
  const board = new ScriptedBoard(script);
  const app = createApp({
    kv: async () => kv,
    board,
    read: async (url) => ({ ok: true, title: `Article at ${url}`, text: NOTE("linked") }),
    visitor: () => `v-${ip}`,
    background: (p) => void jobs.push(p),
    cap: 25,
    seedToken: SEED,
    timeouts: { draft: 500, blind: 500, judge: 500, read: 500, mark: 500 },
    streamMs: 3000,
    ...over,
  });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  };
  const settle = async () => {
    while (jobs.length) await jobs.shift();
  };
  return { kv, app, call, settle, board, setIp: (x: string) => (ip = x) };
}

const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ origin: "notes", basis: "text", title: `Topic ${i}`, text: NOTE(`topic${i}`) }));

describe("api", () => {
  it("reports health and an open budget", async () => {
    const { call } = setup();
    expect((await call("GET", "/health")).json).toMatchObject({ ok: true });
    expect((await call("GET", "/budget")).json).toEqual({ spentCredits: 0, capCredits: 25, open: true, markingOpen: true });
  });

  it("previews a paste without AI and explains bad input", async () => {
    const { call, board } = setup();
    const ok = await call("POST", "/sources/preview", { origin: "links", content: "https://a.example.com/x https://b.example.com/y" });
    expect(ok.status).toBe(200);
    expect(ok.json.sources).toHaveLength(2);
    const bad = await call("POST", "/sources/preview", { origin: "kindle", content: "hello" });
    expect(bad.status).toBe(400);
    expect(bad.json.message).toMatch(/Kindle/);
    expect(board.calls).toEqual({ draft: 0, blind: 0, judge: 0, mark: 0, rewrite: 0 });
  });

  it("sets a paper, streams its events, and lets someone sit it through to a shareable transcript", async () => {
    const { call, settle, kv } = setup();
    const created = await call("POST", "/papers", { title: "My 2026", sources: [...notes(3), { origin: "links", basis: "url", title: "example.com/a", url: "https://example.com/a" }] });
    expect(created.status).toBe(202);
    const { paperId, estimateCredits } = created.json;
    expect(paperId).toMatch(/^[\w-]{22}$/);
    expect(estimateCredits).toBeGreaterThan(0);
    await settle();

    const paper = (await call("GET", `/papers/${paperId}`)).json;
    expect(paper.status).toBe("ready");
    expect(paper.stats).toMatchObject({ sources: 4, read: 4, drafted: 8, accepted: 8, selected: 8 });
    expect(JSON.stringify(paper)).not.toMatch(/answerKey|"quote"|1,400 copies/);

    const sse = await call("GET", `/papers/${paperId}/events`);
    const types = [...sse.text.matchAll(/^event: (.+)$/gm)].map((m) => m[1]);
    expect(types[0]).toBe("paper.started");
    expect(types.at(-1)).toBe("paper.ready");
    expect(types.filter((t) => t === "question.accepted")).toHaveLength(8);
    const resumed = await call("GET", `/papers/${paperId}/events?after=${types.length - 1}`);
    expect([...resumed.text.matchAll(/^event: (.+)$/gm)].map((m) => m[1])).toEqual(["paper.ready"]);

    const sat = await call("POST", `/papers/${paperId}/sittings`, { name: "Ada" });
    expect(sat.status).toBe(201);
    const sid = sat.json.sittingId;
    const [q1, q2] = sat.json.paper.questions;

    // the scripted marker scores by word overlap with the key: echo the key's line for "kept"
    const key = "The first thing to remember is that the topic0 cache held 1,400 copies of one page.";
    const m1 = await call("POST", `/sittings/${sid}/answers`, { questionId: q1.id, answer: key });
    expect(m1.json).toMatchObject({ verdict: "kept", quote: expect.stringContaining("1,400 copies"), sourceTitle: "Topic 0" });
    const m2 = await call("POST", `/sittings/${sid}/answers`, { questionId: q2.id, answer: "dont_remember" });
    expect(m2.json).toMatchObject({ verdict: "faded", dontRemember: true });
    // answering twice returns the first mark
    expect((await call("POST", `/sittings/${sid}/answers`, { questionId: q1.id, answer: "changed my mind" })).json.verdict).toBe("kept");

    const fin = await call("POST", `/sittings/${sid}/finish`, {});
    expect(fin.json).toMatchObject({ keptPct: 13, counts: { kept: 1, faded: 1, unanswered: 6 } });
    const tid = fin.json.id;
    expect((await call("POST", `/sittings/${sid}/finish`, {})).json.id).toBe(tid);
    expect((await call("POST", `/sittings/${sid}/answers`, { questionId: q2.id, answer: "late" })).status).toBe(409);

    const pub = await call("GET", `/transcripts/${tid}`);
    expect(pub.json.items[0].answer).toBeUndefined();
    expect(pub.text).not.toContain(sid);

    const cls = await call("GET", `/papers/${paperId}/class`);
    expect(cls.json).toMatchObject({ sittings: 1, averageKeptPct: 13 });

    const resit = await call("GET", `/sittings/${sid}/resit`);
    expect(resit.json.question.id).not.toBe(q1.id);
    const resitMark = await call("POST", `/sittings/${sid}/resit`, { dontRemember: true });
    expect(resitMark.json).toMatchObject({ verdict: "faded" });

    // every real call is in the ledger: 4 drafts, 8 blind answers, 8 judgements, 1 mark
    expect(await kv.list("ledger/")).toHaveLength(21);
  });

  it("shows full links only to the paper's owner; everyone else sees titles and sites", async () => {
    const { call, settle } = setup({
      read: async (url) => (url.includes("dead") ? { ok: false, reason: "page not found (404)" } : { ok: true, title: "A readable essay", text: NOTE("linked") }),
    });
    const created = await call("POST", "/papers", {
      sources: [
        ...notes(2),
        { origin: "links", basis: "url", title: "docs.example.com/private/plan-q3", url: "https://docs.example.com/private/plan-q3" },
        { origin: "links", basis: "url", title: "intranet.example.org/dead/secret-path", url: "https://intranet.example.org/dead/secret-path" },
      ],
    });
    const { paperId, ownerToken } = created.json;
    expect(ownerToken).toMatch(/^[\w-]{22}$/);
    await settle();

    const shared = await call("GET", `/papers/${paperId}`);
    expect(shared.text).not.toMatch(/private\/plan-q3|secret-path|https:\/\//);
    expect(shared.json.sources[2]).toMatchObject({ title: "A readable essay", site: "docs.example.com" });
    expect(shared.json.sources[3]).toMatchObject({ title: "intranet.example.org", site: "intranet.example.org", status: "unreadable" });
    expect((await call("GET", `/papers/${paperId}`, undefined, { "x-desk26-owner": "not-the-token-at-all-xx" })).text).not.toContain("https://");

    const owned = await call("GET", `/papers/${paperId}`, undefined, { "x-desk26-owner": ownerToken });
    expect(owned.json.sources[2].url).toBe("https://docs.example.com/private/plan-q3");
    expect(owned.json.linksShown).toBe(true);

    const sse = await call("GET", `/papers/${paperId}/events`);
    expect(sse.text).not.toMatch(/secret-path|private\/plan/);

    const sat = (await call("POST", `/papers/${paperId}/sittings`, {})).json;
    const q = sat.paper.questions.find((x: { sourceId: string }) => x.sourceId === "s3");
    const mark = await call("POST", `/sittings/${sat.sittingId}/answers`, { questionId: q.id, answer: "dont_remember" });
    expect(mark.json).toMatchObject({ site: "docs.example.com" });
    expect(mark.json.url).toBeUndefined();
    const t = await call("POST", `/sittings/${sat.sittingId}/finish`, {});
    expect(t.text).not.toContain("https://");
  });

  it("lets only the seed mark a paper's sources as public pages", async () => {
    const { call, settle } = setup();
    const link = { origin: "links", basis: "url", title: "netlify.com/blog/x", url: "https://www.netlify.com/blog/x/" };
    const visitor = (await call("POST", "/papers", { publicLinks: true, sources: [...notes(2), link] })).json;
    const seeded = (await call("POST", "/papers", { publicLinks: true, sources: [...notes(2), link] }, { "x-desk26-seed": SEED })).json;
    await settle();
    const shared = (await call("GET", `/papers/${visitor.paperId}`)).json.sources[2];
    expect(shared.site).toBe("netlify.com");
    expect(shared.url).toBeUndefined();
    expect((await call("GET", `/papers/${seeded.paperId}`)).json.sources[2].url).toBe("https://www.netlify.com/blog/x/");
  });

  it("refuses links it must not fetch before spending anything", async () => {
    const { call } = setup();
    const r = await call("POST", "/papers", { sources: [{ origin: "links", basis: "url", title: "metadata", url: "http://169.254.169.254/latest/meta-data/" }] });
    expect(r.status).toBe(400);
    expect(r.json.message).toMatch(/not allowed/);
  });

  it("closes for new papers when the month's budget is used but keeps marking open", async () => {
    const { call, kv, settle } = setup({ cap: 1, reserveForMarking: 0.3 });
    const ok = await call("POST", "/papers", { sources: notes(3) });
    await settle();
    const sid = (await call("POST", `/papers/${ok.json.paperId}/sittings`, {})).json.sittingId;
    await kv.set("ledger/" + new Date().toISOString().slice(0, 7) + "/0000000000000-spent-800000", { credits: 0.8 });
    const closed = await call("POST", "/papers", { sources: notes(3) });
    expect(closed.status).toBe(409);
    expect(closed.json.error).toBe("closed");
    expect((await call("GET", "/budget")).json).toMatchObject({ open: false, markingOpen: true });
    const paper = (await call("GET", `/papers/${ok.json.paperId}`)).json;
    expect((await call("POST", `/sittings/${sid}/answers`, { questionId: paper.questions[0].id, answer: "something" })).status).toBe(200);
  });

  it("limits papers per visitor per day", async () => {
    const { call, setIp } = setup();
    for (let i = 0; i < 3; i++) expect((await call("POST", "/papers", { sources: notes(3) })).status).toBe(202);
    expect((await call("POST", "/papers", { sources: notes(3) })).status).toBe(429);
    setIp("198.51.100.1");
    expect((await call("POST", "/papers", { sources: notes(3) })).status).toBe(202);
  });

  it("publishes a seeded paper under a stable name only with the seed token", async () => {
    const { call, settle } = setup();
    const { paperId } = (await call("POST", "/papers", { title: "Netlify's 2026", sources: notes(3) }, { "x-desk26-seed": SEED })).json;
    await settle();
    expect((await call("POST", `/papers/${paperId}/alias`, { alias: "netlify-2026" })).status).toBe(403);
    expect((await call("POST", `/papers/${paperId}/alias`, { alias: "netlify-2026" }, { "x-desk26-seed": SEED })).status).toBe(200);
    const named = await call("GET", "/papers/netlify-2026");
    expect(named.json).toMatchObject({ id: paperId, alias: "netlify-2026", title: "Netlify's 2026", status: "ready" });
    expect((await call("POST", "/papers/netlify-2026/sittings", {})).status).toBe(201);
  });

  it("marks eval cases against a set paper only with the seed token, and books them on the ledger", async () => {
    const { call, settle, kv } = setup();
    const { paperId } = (await call("POST", "/papers", { sources: notes(3) }, { "x-desk26-seed": SEED })).json;
    await settle();
    const qid = (await call("GET", `/papers/${paperId}`)).json.questions[0].id;
    const body = { paperId, questionId: qid, answer: "The first thing to remember is that the topic0 cache held 1,400 copies of one page." };
    expect((await call("POST", "/eval/mark", body)).status).toBe(403);
    const r = await call("POST", "/eval/mark", body, { "x-desk26-seed": SEED });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ marker: expect.any(String), verdict: expect.stringMatching(/kept|partly|faded/), probabilities: expect.any(Object) });
    expect((await call("POST", "/eval/mark", { ...body, questionId: "q999" }, { "x-desk26-seed": SEED })).status).toBe(404);
    const ledger = await kv.list("ledger/");
    const purposes = await Promise.all(ledger.map((k) => kv.get<{ purpose: string }>(k)));
    expect(purposes.filter((x) => x?.purpose === "eval")).toHaveLength(1);
  });

  it("reports a marker failure honestly instead of making up a verdict", async () => {
    const { call, settle } = setup({}, { mark: () => new Promise(() => {}) });
    const { paperId } = (await call("POST", "/papers", { sources: notes(3) })).json;
    await settle();
    const sat = (await call("POST", `/papers/${paperId}/sittings`, {})).json;
    const r = await call("POST", `/sittings/${sat.sittingId}/answers`, { questionId: sat.paper.questions[0].id, answer: "a real answer" });
    expect(r.status).toBe(502);
    expect(r.json.error).toBe("marking-failed");
    const state = await call("GET", `/sittings/${sat.sittingId}`);
    expect(state.json.marks).toHaveLength(0);
  });
});
