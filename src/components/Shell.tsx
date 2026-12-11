import { NETLIFY } from "../lib/netlify.ts";
import { Link } from "./ui.tsx";

export function Nav({ path }: { path: string }) {
  const here = (p: string) => (path === p ? "page" : undefined);
  return (
    <header className="wrap">
      <div className="nav">
        <Link href="/" className="wordmark" aria-label="Desk 26, home">
          <i aria-hidden="true" />
          Desk 26
        </Link>
        <nav className="nav-links" aria-label="Primary">
          <Link href="/#how" className="wide">
            How it's set
          </Link>
          <Link href={`/p/${NETLIFY}`} aria-current={here(`/p/${NETLIFY}`)}>
            Netlify's exam
          </Link>
          <Link href="/new" aria-current={here("/new")}>
            Set my exam
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <span>Desk 26 · the exam of everything you read in 2026</span>
        <nav aria-label="Footer">
          <Link href={`/p/${NETLIFY}`}>Netlify's 2026 exam</Link>
          <a href="https://github.com/RaYYeR220/desk26" rel="noopener noreferrer">Source</a>
          <span>Set on Netlify AI Gateway</span>
        </nav>
      </div>
    </footer>
  );
}
