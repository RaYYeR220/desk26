import { useEffect, useRef, useState, type AnchorHTMLAttributes, type CSSProperties, type ReactNode, type RefObject } from "react";
import { followLink } from "../router.ts";

/** A same-site link that changes screens without reloading the page. */
export function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a href={href} onClick={followLink} {...rest}>
      {children}
    </a>
  );
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function useMedia(query: string): boolean {
  const [hit, setHit] = useState(() => typeof matchMedia !== "undefined" && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setHit(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return hit;
}

/** True while the element is on screen and the tab is visible: motion runs only then. */
export function useLive(ref: RefObject<Element | null>): boolean {
  const [onScreen, setOnScreen] = useState(true);
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return onScreen && visible;
}

/** Fades a block in the first time it scrolls into view (a CSS failsafe shows it anyway). */
export function Reveal({ children, className = "", as: Tag = "div", id }: { children: ReactNode; className?: string; as?: "div" | "section"; id?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) return setInView(true);
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setInView(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref} id={id} className={`reveal ${inView ? "in" : ""} ${className}`}>
      {children}
    </Tag>
  );
}

export type GlyphKind = "kept" | "partly" | "faded" | "unanswered" | "struck" | "dropped" | "accepted";

const GLYPH_LABEL: Record<GlyphKind, string> = {
  kept: "kept",
  accepted: "kept",
  partly: "partly",
  faded: "faded",
  unanswered: "unanswered",
  struck: "struck",
  dropped: "dropped",
};

/** Marks are never colour alone: solid, half, hollow or a strike, with the word for screen readers. */
export function Glyph({ kind, large = false, label = true }: { kind: GlyphKind; large?: boolean; label?: boolean }) {
  return (
    <span className={`g ${kind}${large ? " lg" : ""}`} role={label ? "img" : undefined} aria-label={label ? GLYPH_LABEL[kind] : undefined} aria-hidden={label ? undefined : true} />
  );
}

export function ModelBadges({ marking = true }: { marking?: boolean }) {
  return (
    <div className="badges" aria-label="Who does what">
      <span className="badge">
        writer <b>claude-haiku-5-5</b>
      </span>
      <span className="badge">
        blind examiner <b>gpt-6-luna</b>
      </span>
      {marking && (
        <span className="badge">
          marking <b>Decisions API</b>
        </span>
      )}
    </div>
  );
}

export function Skeleton({ w = "100%", h = 14, style }: { w?: string | number; h?: number; style?: CSSProperties }) {
  return <span className="sk" style={{ width: w, height: h, ...style }} aria-hidden="true" />;
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/** Copies a link and says so for a moment. */
export function CopyLink({ url, label = "Copy link", done = "Copied" }: { url: string; label?: string; done?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-s btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch {
          prompt("Copy this link", url);
        }
      }}
    >
      <span aria-live="polite">{copied ? done : label}</span>
    </button>
  );
}
