import { describe, expect, it } from "vitest";
import { MemoryKV } from "../server/kv.ts";
import { newPaper } from "../server/paper.ts";
import { PaperStore } from "../server/papers.ts";
import { applyCopy, planCopy } from "../scripts/copy-paper.ts";
import type { PaperEvent } from "../server/types.ts";

async function seeded() {
  const src = new MemoryKV();
  const store = new PaperStore(src);
  const paper = { ...newPaper({ id: "p-real", title: "Netlify's 2026", sources: [{ origin: "notes", basis: "text", title: "A", text: "x".repeat(50) }] }, 1), status: "ready" as const, alias: "netlify-2026" };
  await store.put(paper);
  await store.setAlias("netlify-2026", "p-real");
  const events = [{ seq: 1, at: 1, type: "paper.started", title: "t", sources: 1, estimateCredits: 0.1 }] as PaperEvent[];
  await store.seal("p-real", events);
  await src.set("ledger/2026-12/0000000000001-aaaaaa-100000", { credits: 0.1 });
  return src;
}

describe("copy-paper", () => {
  it("plans the paper, its event log and its alias, and writes nothing on a dry run", async () => {
    const src = await seeded();
    const dst = new MemoryKV();
    const plan = await planCopy(src, dst, "netlify-2026");
    expect(plan.writes).toEqual([
      { key: "papers/p-real", exists: false },
      { key: "eventlog/p-real", exists: false },
      { key: "alias/netlify-2026", exists: false },
    ]);
    expect(await dst.list("")).toEqual([]);
  });

  it("copies so the destination serves the same paper by name, without the ledger", async () => {
    const src = await seeded();
    const dst = new MemoryKV();
    await applyCopy(dst, await planCopy(src, dst, "netlify-2026"), false);
    const copied = await new PaperStore(dst).get("netlify-2026");
    expect(copied).toMatchObject({ id: "p-real", status: "ready" });
    expect(await new PaperStore(dst).events("p-real")).toHaveLength(1);
    expect(await dst.list("ledger/")).toEqual([]);
  });

  it("refuses to overwrite a paper already in the destination unless forced", async () => {
    const src = await seeded();
    const dst = new MemoryKV();
    await applyCopy(dst, await planCopy(src, dst, "p-real"), false);
    const again = await planCopy(src, dst, "p-real");
    await expect(applyCopy(dst, again, false)).rejects.toThrow(/already in the destination/);
    await expect(applyCopy(dst, again, true)).resolves.toBeUndefined();
  });
});
