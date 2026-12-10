import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkUrl, isBlockedAddress, safeFetch } from "../server/fetch.ts";

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd00:ec2::254",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::a9fe:a9fe",
    "2001:db8::1",
    "fe80::1%eth0",
  ])("blocks %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4001:80e::200e", "::ffff:8.8.8.8"])("allows %s", (ip) =>
    expect(isBlockedAddress(ip)).toBe(false),
  );
});

describe("checkUrl", () => {
  it("accepts plain http(s) on default ports", () => {
    expect(checkUrl("https://example.com/a?b=1")).toBeNull();
    expect(checkUrl("http://example.com:80/")).toBeNull();
  });
  it.each([
    ["ftp://example.com/x", /http/],
    ["file:///etc/passwd", /http/],
    ["https://user:pw@example.com/", /password/],
    ["https://example.com:8443/", /port/],
    ["https://127.0.0.1/", /not allowed/],
    ["http://[::1]/", /not allowed/],
    ["not a url", /isn't a link/],
  ])("refuses %s", (url, reason) => expect(checkUrl(url)).toMatch(reason));
});

describe("safeFetch", () => {
  let server: Server;
  let base: string;
  let port: number;
  // The test server lives on loopback, which the real check refuses; allow exactly it here.
  const opts = () => ({ ports: [port], blocked: (ip: string) => ip !== "127.0.0.1" && isBlockedAddress(ip), timeoutMs: 1500 });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const u = req.url ?? "/";
      if (u === "/article") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><body><p>Hello</p></body></html>");
      } else if (u === "/gz") {
        res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
        res.end(gzipSync("compressed words"));
      } else if (u.startsWith("/hop/")) {
        const n = Number(u.slice(5));
        res.writeHead(302, { location: n > 0 ? `/hop/${n - 1}` : "/article" });
        res.end();
      } else if (u === "/to-metadata") {
        res.writeHead(301, { location: `http://169.254.169.254:${port}/latest/meta-data/` });
        res.end();
      } else if (u === "/pdf") {
        res.writeHead(200, { "content-type": "application/pdf" });
        res.end("%PDF-1.7");
      } else if (u === "/huge") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("x".repeat(2 * 1024 * 1024 + 10));
      } else if (u === "/forbidden") {
        res.writeHead(403, { "content-type": "text/html" });
        res.end("no");
      } else if (u === "/slow") {
        // never answers
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("fetches an html page", async () => {
    const r = await safeFetch(`${base}/article`, opts());
    expect(r).toMatchObject({ ok: true, contentType: "text/html", body: "<html><body><p>Hello</p></body></html>" });
  });

  it("decodes gzip", async () => {
    expect(await safeFetch(`${base}/gz`, opts())).toMatchObject({ ok: true, body: "compressed words" });
  });

  it("follows up to three redirects and refuses a fourth", async () => {
    expect(await safeFetch(`${base}/hop/2`, opts())).toMatchObject({ ok: true, url: `${base}/article` });
    expect(await safeFetch(`${base}/hop/3`, opts())).toMatchObject({ ok: false, reason: expect.stringMatching(/redirects/) });
  });

  it("re-checks every redirect target", async () => {
    expect(await safeFetch(`${base}/to-metadata`, opts())).toMatchObject({ ok: false, reason: expect.stringMatching(/not allowed/) });
  });

  it("refuses non-text content, oversized bodies, error statuses and slow servers", async () => {
    expect(await safeFetch(`${base}/pdf`, opts())).toMatchObject({ ok: false, reason: expect.stringMatching(/not a web page/) });
    expect(await safeFetch(`${base}/huge`, opts())).toMatchObject({ ok: false, reason: expect.stringMatching(/too large/) });
    expect(await safeFetch(`${base}/forbidden`, opts())).toMatchObject({ ok: false, status: 403, reason: expect.stringMatching(/403/) });
    expect(await safeFetch(`${base}/slow`, { ...opts(), timeoutMs: 300 })).toMatchObject({ ok: false, reason: expect.stringMatching(/timed out/) });
  });

  it("refuses hosts that resolve to private addresses", async () => {
    const r = await safeFetch(`http://intranet.test:${port}/`, { ...opts(), resolve: async () => [{ address: "10.0.0.5", family: 4 }] });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/not allowed/) });
  });
});
