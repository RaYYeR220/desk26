import { useEffect, useState, type MouseEvent } from "react";

export type Route =
  | { name: "landing" }
  | { name: "new" }
  | { name: "paper"; id: string }
  | { name: "sitting"; sid: string; start?: string }
  | { name: "transcript"; tid: string }
  | { name: "notfound" };

const ID = /^[\w-]{1,64}$/;

/** Every screen has its own URL; anything else is the 404 page. */
export function match(pathname: string, search = ""): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "landing" };
  if (path === "/new") return { name: "new" };
  const m = /^\/(p|s|t)\/([^/]+)$/.exec(path);
  if (!m || !ID.test(m[2])) return { name: "notfound" };
  if (m[1] === "p") return { name: "paper", id: m[2] };
  if (m[1] === "t") return { name: "transcript", tid: m[2] };
  const start = new URLSearchParams(search).get("q") ?? undefined;
  return { name: "sitting", sid: m[2], start: start && ID.test(start) ? start : undefined };
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const url = new URL(to, location.href);
  if (url.origin !== location.origin) {
    location.href = to;
    return;
  }
  if (opts.replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  dispatchEvent(new PopStateEvent("popstate"));
  if (url.hash) {
    requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" }));
  } else if (!opts.replace) {
    scrollTo({ top: 0 });
  }
}

export function useLocation() {
  const [loc, setLoc] = useState({ pathname: location.pathname, search: location.search });
  useEffect(() => {
    const on = () => setLoc({ pathname: location.pathname, search: location.search });
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return loc;
}

/** Follows a same-site link without reloading, unless the visitor asked for a new tab. */
export function followLink(e: MouseEvent<HTMLAnchorElement>) {
  const a = e.currentTarget;
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === "_blank") return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  e.preventDefault();
  if (url.pathname === location.pathname && url.hash) {
    history.replaceState(null, "", url);
    document.getElementById(url.hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  navigate(url.pathname + url.search + url.hash);
}
