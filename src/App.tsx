import { lazy, Suspense } from "react";
import { Footer, Nav } from "./components/Shell.tsx";
import { Landing } from "./pages/Landing.tsx";
import { NotFound } from "./pages/NotFound.tsx";
import { match, useLocation } from "./router.ts";

const NewPaper = lazy(() => import("./pages/NewPaper.tsx"));
const PaperPage = lazy(() => import("./pages/Paper.tsx"));
const SittingPage = lazy(() => import("./pages/Sitting.tsx"));
const TranscriptPage = lazy(() => import("./pages/Transcript.tsx"));

function Loading() {
  return (
    <div className="wrap page-head" aria-busy="true">
      <span className="sk" style={{ width: 180, height: 14 }} />
      <span className="sk" style={{ width: "min(640px, 90%)", height: 56, marginTop: 22 }} />
      <span className="sk" style={{ width: "min(460px, 70%)", height: 18, marginTop: 22 }} />
    </div>
  );
}

export function App() {
  const { pathname, search } = useLocation();
  const route = match(pathname, search);

  let page;
  switch (route.name) {
    case "landing":
      page = <Landing />;
      break;
    case "new":
      page = <NewPaper />;
      break;
    case "paper":
      page = <PaperPage id={route.id} key={route.id} />;
      break;
    case "sitting":
      page = <SittingPage sid={route.sid} start={route.start} key={route.sid} />;
      break;
    case "transcript":
      page = <TranscriptPage tid={route.tid} key={route.tid} />;
      break;
    default:
      page = <NotFound />;
  }

  return (
    <div className="app">
      <div className="grain" aria-hidden="true" />
      <div className="glow" aria-hidden="true" />
      {route.name !== "landing" && <Nav path={pathname} />}
      <main id="main">
        <Suspense fallback={<Loading />}>{page}</Suspense>
      </main>
      <Footer />
    </div>
  );
}
