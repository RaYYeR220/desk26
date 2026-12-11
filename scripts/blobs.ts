// Opens a deployed Desk 26 store from a local script with the Netlify CLI's login token.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BlobsKV } from "../server/kv.ts";

export const SITE_ID = "f8d57b99-2575-4f69-8df1-29e1fc2e8a2a";

function cliToken(): string {
  const dir = process.env.APPDATA ? join(process.env.APPDATA, "netlify", "Config") : join(process.env.HOME ?? "", ".config", "netlify");
  const cfg = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  return cfg.users[cfg.userId].auth.token;
}

export const openStore = (name: string) => BlobsKV.open(name, { siteID: SITE_ID, token: cliToken() });
