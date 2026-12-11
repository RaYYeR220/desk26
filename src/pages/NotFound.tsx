import { Link, useTitle } from "../components/ui.tsx";
import { NETLIFY } from "../lib/netlify.ts";

export function NotFound({ title = "This page isn't on the paper.", detail }: { title?: string; detail?: string }) {
  useTitle("Not found · Desk 26");
  return (
    <section className="wrap page-head nf">
      <p className="eyebrow mono">404</p>
      <h1 className="display">{title}</h1>
      <p className="lede">{detail ?? "The link may be cut short, or the paper it pointed to was never set. Netlify's 2026 exam is always open."}</p>
      <div className="ctas left" style={{ marginTop: 30 }}>
        <Link className="btn btn-p" href={`/p/${NETLIFY}`}>
          Sit Netlify's 2026 exam
        </Link>
        <Link className="btn btn-s" href="/">
          Back to the desk <span className="arrow">→</span>
        </Link>
      </div>
    </section>
  );
}
