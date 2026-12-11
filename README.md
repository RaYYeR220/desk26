# Desk 26

<!-- desk26:figure -->
5 of the 13 questions the board drafted about Netlify's own 2026 posts could be answered by a model that never read them. Desk 26 throws those out and asks you the rest.
<!-- /desk26:figure -->

Year-end wraps count what you consumed. Desk 26 tests what stayed: bring your year's reading, and an examiner board of models from two providers sets a paper only someone who actually read it could pass. You sit it, and every miss comes back with the exact line you forgot.

**Try it:** [desk26.netlify.app](https://desk26.netlify.app) · **Netlify's 2026 exam**, set from Netlify's own posts this year: [desk26.netlify.app/p/netlify-2026](https://desk26.netlify.app/p/netlify-2026) · reviewing it: [JUDGES.md](JUDGES.md)

## How a paper is set

Bring links, notes, Kindle highlights (`My Clippings.txt`), browser bookmarks, or a Readwise or Goodreads export. Pick up to eight pieces. Then, all through Netlify AI Gateway with no API keys in the code:

1. **Drafted with the exact line.** `claude-haiku-5-5` reads each piece and drafts questions (three per piece on a paper of up to five pieces, two on longer ones), each with the line that answers it, copied word for word. A check with no model in it drops any question whose line isn't really in the piece. A question that asks two things at once gets one short rewrite into a single question, checked again; up to two per piece go on to the blind test and the rest are held in reserve.
2. **Struck if answerable blind.** `gpt-6-luna`, from another provider, answers every question without the text. The Decisions API judges whether that blind answer states the key fact; if it does, the question is struck, because it doesn't test whether you read anything. If fewer than three questions survive, the held ones are tested before the paper gives up.
3. **Marked by the Decisions API.** You answer from memory. Three checks on each answer (does it state the key's specific, does it say something the line contradicts, does it point the right way) decide kept, partly or faded, and the line it came from is quoted back with the part you needed marked.

The whole setting streams to the page as it happens, and a reload replays it. You get a transcript: how much of your reading you kept (partly counts a half), marks per source, what stuck, what faded, and one faded question a morning to resit. Share the paper and others sit it too; the class sees the average and the hardest question.

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>Vite + React"] -->|"/api/*"| S["Netlify Server<br/>Hono"]
  S -->|"fetch, read"| W["The pages you read"]
  subgraph G["Netlify AI Gateway"]
    A["Anthropic<br/>claude-haiku-5-5<br/>writer"]
    O["OpenAI<br/>gpt-6-luna<br/>blind examiner"]
    D["OpenAI Decisions API<br/>strike + marking"]
  end
  S --> A
  S --> O
  S --> D
  S --> K[("Netlify Blobs<br/>papers · events · sittings · ledger")]
```

One Netlify Server function (`netlify/server/index.ts`) serves `/api/*`; everything else is the static app. The board lives in `server/board.ts`, the setting pipeline in `server/paper.ts`, marking in `server/marking.ts` and `server/verdict.ts`. Blobs hold each paper, its event log (so the live view can replay), sittings, transcripts, class rows and an append-only spend ledger. Drafts and production use separate stores.

## How marking is checked

The marker is checked against 28 answers to Netlify's paper, written down before any tuning ([`eval/marking-cases.json`](eval/marking-cases.json)): for each of the eight questions a correct paraphrase (kept), the right direction without the specific (partly) and a wrong specific (faded), plus four edge cases. [`scripts/eval-marking.ts`](scripts/eval-marking.ts) runs them through the real marker on a deploy; the tables below are written from its results by [`scripts/render-eval.ts`](scripts/render-eval.ts).

The cases file contains answers to Netlify's 2026 exam: sit it first.

<!-- desk26:eval -->
Every full run, core cases right: choice-v1 13/24 (7 wrong specifics through) · checks-v2 18/24 · checks-v3 20/24 **shipped** · checks-v4 19/24.

**choice-v1**: 13 of 24 core cases right, 17 of 28 with the edge cases; 7 wrong specifics marked kept or partly. Results: [`eval/results-2026-12-11-choice-v1.json`](eval/results-2026-12-11-choice-v1.json).

| expected \ marked | kept | partly | faded |
|---|---|---|---|
| kept | 6 | 2 | 1 |
| partly | 1 | 9 | 0 |
| faded | 0 | 7 | 2 |

**checks-v3**: 20 of 24 core cases right, 23 of 28 with the edge cases; no wrong specific got through. Results: [`eval/results-2026-12-11-checks-v3.json`](eval/results-2026-12-11-checks-v3.json), the same marker calls as [`eval/results-2026-12-11-checks-v2.json`](eval/results-2026-12-11-checks-v2.json) under a stricter rule.

| expected \ marked | kept | partly | faded |
|---|---|---|---|
| kept | 8 | 1 | 0 |
| partly | 0 | 6 | 4 |
| faded | 0 | 0 | 9 |

Still wrong: `q6-partly` (expected partly, marked faded), `q8-partly` (expected partly, marked faded), `q10-partly` (expected partly, marked faded), `q11-kept` (expected kept, marked partly), `edge-right-plus-wrong` (expected partly, marked faded).
<!-- /desk26:eval -->

The first marker asked one choice question and let confident wrong names through as "partly". Splitting it into three checks fixed that; the misses left are incomplete answers that the contradiction check reads as wrong, so they fade instead of counting a half. Rewording that check to forgive incomplete answers (checks-v4) made it noisier overall, so the app keeps checks-v3. A wrong specific never gets credit.

## Spending and the monthly budget

Every model call is written to an append-only ledger in Blobs with its tokens and its cost in credits. Setting a paper costs about 0.08 to 0.13 credits per piece: three links cost 0.26 to 0.39 in our runs, Netlify's eight-piece paper 0.68. Marking one answer costs about 0.02. Before a paper starts, its cost is estimated and held; if this month's spend plus the estimate would cross `MONTHLY_AI_CREDIT_CAP` (default 25), the desk closes for new papers and says so, while papers already set can still be sat. "I don't remember" never calls a model. Each visitor gets three papers a day.

## Privacy

If you share a paper, others see the titles and sites of its sources, never your links; the full links stay with the browser that set it. A shared transcript shows marks, questions and lines, and your answers only if you choose to include them. Daily limits use a salted hash of your IP that changes every day; the IP itself is never stored. Pasted links are fetched on the server with private and local addresses refused.

## Honest limits

- The gateway only answers deployed sites, so local development runs a scripted board with no models in it.
- Goodreads only has titles: those questions are set from the examiner's knowledge of the book, and Desk 26 can't check you read it. The page says so on every such question.
- The Decisions API is in beta.
- A paper reads at most eight pieces, through a window of 5,000 characters each (3,500 when there are more than six).
- The marker is not perfect; the table above shows where it still disagrees with a fair examiner.
- `eval/marking-cases.json` contains right answers to Netlify's 2026 exam. Sit it first.

## Running it

Node 24.

```sh
npm install
npm test            # 182 tests: parsers, the paper pipeline with a scripted board, marking, budget, the page's logic
npm run typecheck
npm run dev         # build + netlify dev on http://localhost:8891 (scripted board, no AI)
npm run dev:ui      # Vite with hot reload, proxying /api to netlify dev
```

Real AI only runs on deployed Netlify contexts, where AI Gateway injects its credentials.

```sh
node scripts/smoke.ts <baseUrl> [url ...]                                      # set, watch, sit and mark a paper end to end
SEED_TOKEN=... node scripts/seed-netlify-paper.ts <baseUrl> --file netlify-2026.json   # Netlify's 2026 paper
node scripts/copy-paper.ts netlify-2026 [--apply]                              # copy a set paper from the draft store to production
node scripts/snapshot-netlify.ts <baseUrl> netlify-2026.json                   # the landing's first-paint copy of Netlify's paper
SEED_TOKEN=... node scripts/eval-marking.ts <baseUrl>                          # run the marking eval on a deploy
node scripts/render-eval.ts                                                    # rewrite this README's figure and eval tables
node scripts/ledger.ts [store]                                                 # this month's spend, call by call
```

Environment: `VISITOR_SALT` (required outside local dev), `MONTHLY_AI_CREDIT_CAP` (default 25), `SEED_TOKEN` (seed and eval only).

## License

MIT, see [LICENSE](LICENSE).
