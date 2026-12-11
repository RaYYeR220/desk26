# Desk 26

Sit the exam of everything you read in 2026.

Year-end wraps count what you consumed and tell you how well you did. Desk 26 tests what stayed. Bring your year's reading (links, notes, Kindle highlights, browser bookmarks, a Readwise or Goodreads export) and an examiner board of models from different providers, all through Netlify AI Gateway, sets a paper only someone who actually read those pieces could pass:

1. **The writer** (Anthropic's Haiku 5.5) drafts two questions from each piece, each with the exact line that answers it.
2. **Two checks with no model in them** throw out any question that asks two things at once, and any whose line isn't really in the text.
3. **The blind examiner** (OpenAI's GPT-6 Luna, a different provider) tries to answer every question *without* the text. The Decisions API judges whether it got the key fact; anything it gets right is struck as answerable without reading.
4. You sit the paper. The Decisions API marks each answer kept, partly or faded, with probabilities, and shows you the line it came from. An answer only counts as kept when the marker is sure of it.

You get a transcript: the share of your reading you kept, marks per source, and for every miss the line you forgot. Share the paper and others can sit it too; the class sees the average and the hardest question. A paper reads up to eight sources. If you share it, others see titles and sites, not your links; the full links stay with the browser that set it.

## Running it

Node 24.

```sh
npm install
npm test            # parsers, the paper pipeline with a scripted board, marking, budget
npm run typecheck
npm run dev         # build + netlify dev on http://localhost:8891 (scripted board, no AI)
npm run dev:ui      # Vite with hot reload, proxying /api to netlify dev
```

Real AI only runs on deployed Netlify contexts, where AI Gateway injects its credentials. Locally the board is scripted.

```sh
node scripts/smoke.ts <baseUrl> [url ...]     # set, watch, sit and mark a paper end to end
SEED_TOKEN=... node scripts/seed-netlify-paper.ts <baseUrl> --file netlify-2026.json [--urls a,b,c]   # Netlify's 2026 paper
node scripts/copy-paper.ts netlify-2026 [--apply]   # copy a set paper from the draft store to production (dry run by default)
node scripts/export-paper.ts <store> <paperId|alias> --paper out.json --events out-events.json
node scripts/ledger.ts [store]                       # this month's spend, call by call
node scripts/snapshot-netlify.ts <baseUrl> netlify-2026.json   # the landing's first-paint copy of Netlify's paper
```

Environment: `VISITOR_SALT` (required outside local dev), `MONTHLY_AI_CREDIT_CAP` (default 25), `SEED_TOKEN` (seed script only).

## Spending

A paper costs about 0.08 to 0.1 credits per source it reads (one writer call per source, then a blind answer and a judgement per surviving question); marking an answer costs under 0.01. Papers with more than six sources read a 3,500-character window of each instead of 5,000, so a full paper of eight stays under 0.8 credits (Netlify's 2026 paper: 0.68).

Every model call is written to an append-only ledger in Netlify Blobs with its tokens and cost in credits. Before a paper starts, its cost is estimated and held; if this month's spend plus the estimate would cross the cap, the desk closes for new papers (papers already set can still be sat, until the cap itself). Each visitor gets a few papers a day.
