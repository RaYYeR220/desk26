// Prints this month's AI spend from a deployed store's ledger, call by call.
//
//   node scripts/ledger.ts [desk26|desk26-draft] [YYYY-MM]
//
// Reads Blobs with the Netlify CLI's login token; nothing is written.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BlobsKV } from "../server/kv.ts";
import type { LedgerEntry } from "../server/budget.ts";

const SITE_ID = "f8d57b99-2575-4f69-8df1-29e1fc2e8a2a";
const [name = "desk26-draft", month = new Date().toISOString().slice(0, 7)] = process.argv.slice(2);

function cliToken(): string {
  const dir = process.env.APPDATA ? join(process.env.APPDATA, "netlify", "Config") : join(process.env.HOME ?? "", ".config", "netlify");
  const cfg = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  return cfg.users[cfg.userId].auth.token;
}

const kv = await BlobsKV.open(name, { siteID: SITE_ID, token: cliToken() });
const keys = await kv.list(`ledger/${month}/`);
const rows = (await Promise.all(keys.map((k) => kv.get<LedgerEntry>(k)))).filter((r): r is LedgerEntry => r !== null);
const by = new Map<string, { calls: number; inTok: number; outTok: number; credits: number }>();
for (const r of rows) {
  const k = `${r.purpose.padEnd(6)} ${r.model}`;
  const a = by.get(k) ?? { calls: 0, inTok: 0, outTok: 0, credits: 0 };
  a.calls++;
  a.inTok += r.inTok;
  a.outTok += r.outTok;
  a.credits += r.credits;
  by.set(k, a);
}
for (const [k, a] of by) {
  console.log(`${k.padEnd(28)} ${String(a.calls).padStart(4)} calls  avg in ${Math.round(a.inTok / a.calls)}  avg out ${Math.round(a.outTok / a.calls)}  ${a.credits.toFixed(4)} cr`);
}
const estimated = rows.filter((r) => r.estimated).length;
console.log(`${name} ${month}: ${rows.length} calls, ${rows.reduce((s, r) => s + r.credits, 0).toFixed(4)} credits${estimated ? ` (${estimated} timed out, booked at an assumed cost)` : ""}`);
