import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/*
 * Fetching pages people paste in. Any URL could point at the platform's own network, so
 * every hop is checked: http(s) only, default ports, the resolved addresses must be public,
 * redirects are followed by hand and re-checked, and the connection uses the exact address
 * that was checked (no second DNS lookup to rebind).
 */

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const v4ToInt = (ip: string) => ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
const V4_RANGES = V4_BLOCKED.map(([base, bits]) => {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return { net: (v4ToInt(base) & mask) >>> 0, mask };
});

function v4Blocked(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_RANGES.some((r) => ((n & r.mask) >>> 0) === r.net);
}

/** Eight 16-bit groups of an IPv6 address, or null if it doesn't parse. */
function expandV6(input: string): number[] | null {
  let ip = input.split("%")[0].toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (dotted) {
    const n = v4ToInt(dotted[1]);
    ip = ip.slice(0, -dotted[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array(fill).fill("0"), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip.split("%")[0]);
  if (kind === 4) return v4Blocked(ip);
  const g = expandV6(ip);
  if (!g) return true;
  const embeddedV4 = () => `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Blocked(embeddedV4()); // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4Blocked(embeddedV4()); // NAT64
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1, old IPv4-compatible
  if (g[0] === 0x2002) return true; // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true; // Teredo, documentation
  if (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local (incl. cloud metadata fd00:ec2::254)
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // link/site local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  ports?: number[];
  contentTypes?: string[];
  blocked?: (ip: string) => boolean;
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
}

export type FetchResult =
  | { ok: true; url: string; status: number; contentType: string; body: string }
  | { ok: false; reason: string; status?: number };

const DEFAULTS = {
  timeoutMs: 8000,
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 3,
  ports: [80, 443],
  contentTypes: ["text/html", "application/xhtml+xml", "text/plain", "text/calendar"],
};

/** Why a URL can't be fetched, or null if it can (before DNS). */
export function checkUrl(raw: string, opts: Pick<FetchOptions, "ports" | "blocked"> = {}): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "that isn't a link";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "only http and https links can be read";
  if (url.username || url.password) return "links with a username or password can't be read";
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!(opts.ports ?? DEFAULTS.ports).includes(port)) return `port ${port} is not allowed`;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && (opts.blocked ?? isBlockedAddress)(host)) return "that address is not allowed";
  return null;
}

class Refused extends Error {}

function statusReason(status: number): string {
  if (status === 401 || status === 403) return `the site refused to share it (${status})`;
  if (status === 402) return "paywall (402)";
  if (status === 404 || status === 410) return `page not found (${status})`;
  if (status === 429) return "the site is rate limiting (429)";
  if (status >= 500) return `the site had an error (${status})`;
  return `unexpected response (${status})`;
}

function errorReason(e: unknown): string {
  if (e instanceof Refused) return e.message;
  const code = (e as { code?: string }).code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "site not found";
  if (code === "ECONNREFUSED" || code === "ECONNRESET") return "couldn't connect to the site";
  if (code && /CERT|SSL|TLS/.test(code)) return "the site's secure connection failed";
  return "couldn't load the page";
}

function decode(buf: Buffer, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

export async function safeFetch(start: string, options: FetchOptions = {}): Promise<FetchResult> {
  const o = { ...DEFAULTS, ...options };
  const blocked = o.blocked ?? isBlockedAddress;
  const resolve = o.resolve ?? ((host: string) => dnsLookup(host, { all: true, verbatim: true }));
  const deadline = Date.now() + o.timeoutMs;
  let current = start;

  for (let hop = 0; hop <= o.maxRedirects; hop++) {
    const bad = checkUrl(current, { ports: o.ports, blocked });
    if (bad) return { ok: false, reason: bad };
    const url = new URL(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, reason: "timed out" };

    let res: IncomingMessage;
    let abort: () => void = () => {};
    try {
      ({ res, abort } = await open(url, remaining, blocked, resolve));
    } catch (e) {
      return { ok: false, reason: e instanceof Error && e.message === "timeout" ? "timed out" : errorReason(e) };
    }

    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      abort();
      if (hop === o.maxRedirects) return { ok: false, reason: `too many redirects (more than ${o.maxRedirects})` };
      current = new URL(res.headers.location, url).href;
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      abort();
      return { ok: false, status, reason: statusReason(status) };
    }
    const contentType = String(res.headers["content-type"] ?? "").toLowerCase();
    const mime = contentType.split(";")[0].trim();
    if (!o.contentTypes.includes(mime)) {
      res.resume();
      abort();
      return { ok: false, status, reason: `not a web page (${mime || "unknown type"})` };
    }
    const declared = Number(res.headers["content-length"] ?? 0);
    if (declared > o.maxBytes) {
      res.resume();
      abort();
      return { ok: false, status, reason: "page too large" };
    }
    try {
      const buf = await readBody(res, o.maxBytes, deadline - Date.now());
      return { ok: true, url: url.href, status, contentType: mime, body: decode(buf, contentType) };
    } catch (e) {
      return { ok: false, status, reason: e instanceof Error && e.message === "timeout" ? "timed out" : e instanceof Refused ? e.message : "couldn't read the page" };
    } finally {
      abort();
    }
  }
  return { ok: false, reason: "too many redirects" };
}

function open(
  url: URL,
  timeoutMs: number,
  blocked: (ip: string) => boolean,
  resolve: (host: string) => Promise<{ address: string; family: number }[]>,
): Promise<{ res: IncomingMessage; abort: () => void }> {
  // The connection is made to the address checked here, so a second lookup can't swap it.
  const lookup: LookupFunction = (hostname, opts, cb) => {
    resolve(hostname).then(
      (all) => {
        if (!all.length) return cb(Object.assign(new Error("no address"), { code: "ENOTFOUND" }), "", 4);
        if (all.some((a) => blocked(a.address))) return cb(new Refused("that address is not allowed"), "", 4);
        if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: typeof all) => void)(null, all);
        else cb(null, all[0].address, all[0].family);
      },
      (e) => cb(e, "", 4),
    );
  };
  return new Promise((resolvePromise, reject) => {
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        method: "GET",
        lookup,
        headers: {
          "user-agent": "Desk26/1.0 (+https://desk26.netlify.app; reads one page you asked it to)",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1",
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en;q=1, *;q=0.5",
        },
      },
      (res) => {
        clearTimeout(timer);
        resolvePromise({ res, abort: () => req.destroy() });
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs);
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end();
  });
}

function readBody(res: IncomingMessage, maxBytes: number, timeoutMs: number): Promise<Buffer> {
  const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
  const stream =
    enc === "gzip" || enc === "x-gzip" ? res.pipe(createGunzip()) : enc === "deflate" ? res.pipe(createInflate()) : enc === "br" ? res.pipe(createBrotliDecompress()) : res;
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => {
      res.destroy();
      reject(new Error("timeout"));
    }, Math.max(1, timeoutMs));
    stream.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        clearTimeout(timer);
        res.destroy();
        reject(new Refused("page too large"));
        return;
      }
      chunks.push(c);
    });
    stream.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    stream.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}
