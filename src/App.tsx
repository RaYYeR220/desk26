import { useEffect, useState } from "react";
import { Home } from "./pages/Home.tsx";
import { PaperPage } from "./pages/Paper.tsx";
import { SittingPage } from "./pages/Sitting.tsx";
import { TranscriptPage } from "./pages/Transcript.tsx";

export function navigate(path: string) {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);

  const [, section, id] = path.split("/");
  let page = <Home />;
  if (section === "p" && id) page = <PaperPage id={id} key={id} />;
  else if (section === "s" && id) page = <SittingPage sid={id} key={id} />;
  else if (section === "t" && id) page = <TranscriptPage tid={id} key={id} />;

  return (
    <>
      <header>
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <strong>Desk 26</strong>
        </a>{" "}
        <span className="muted">— sit the exam of everything you read in 2026</span>
      </header>
      <main>{page}</main>
    </>
  );
}
