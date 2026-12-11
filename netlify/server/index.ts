import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { getContext, type Config } from "@netlify/server";
import { createApp } from "../../server/app.ts";
import { GatewayBoard, type Board } from "../../server/board.ts";
import { readLink } from "../../server/extract.ts";
import { BlobsKV, type KV } from "../../server/kv.ts";
import { ScriptedBoard } from "../../server/scripted.ts";
import { dayOf } from "../../server/util.ts";

const env = (k: string, d = "") => process.env[k] ?? d;
const localDev = env("NETLIFY_DEV") === "true";

// Local `netlify dev` can't reach AI Gateway on this plan, so it runs the scripted board.
const scripted = localDev || env("BOARD") === "scripted";
const board: Board = scripted ? new ScriptedBoard() : new GatewayBoard({ blindReasoning: env("BLIND_REASONING", "none") });

const salt = env("VISITOR_SALT");
if (!localDev && salt.length < 16) throw new Error("VISITOR_SALT must be set (16+ characters) outside local development.");

/** Drafts and production share the site's Blobs, so every deploy context outside production gets its own store. */
const storeName = () => (getContext().deploy.context === "production" ? "desk26" : "desk26-draft");
let kv: Promise<KV> | null = null;
const store = () => {
  kv ??= BlobsKV.open(storeName());
  return kv;
};

const app = createApp({
  kv: store,
  board,
  read: (url) => readLink(url),
  visitor: () => createHash("sha256").update(`${salt || "local"}:${dayOf(Date.now())}:${getContext().ip ?? "unknown"}`).digest("base64url").slice(0, 22),
  background: (p) => getContext().waitUntil(p),
  cap: Number(env("MONTHLY_AI_CREDIT_CAP", "25")) || 25,
  seedToken: env("SEED_TOKEN") || undefined,
  describe: () => ({ board: scripted ? "scripted" : "gateway", store: storeName() }),
});

export default async (req: Request) => {
  const { pathname } = new URL(req.url);
  // In production the server only sees /api/*. `netlify dev` also hands it the page
  // rewrites, so serve the app shell for those.
  if (localDev && !pathname.startsWith("/api/") && req.method === "GET") {
    const html = await readFile(new URL("../../dist/index.html", import.meta.url), "utf8").catch(() => null);
    if (html) return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  return app.fetch(req);
};

export const config: Config = {
  path: "/api/*",
  region: "fra",
};
