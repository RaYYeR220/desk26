# Review Desk 26 in 5 minutes

1. **The landing**: [desk26.netlify.app](https://desk26.netlify.app). Twelve cards, one real Netlify post from each month of 2026. The cards whose post is on Netlify's paper open and show what the board did with it: questions it kept (no hint of the answer) and questions it struck because a model answered them without reading. Click a card, or use the arrow keys.
2. **Netlify's 2026 exam**: [desk26.netlify.app/p/netlify-2026](https://desk26.netlify.app/p/netlify-2026). The eight posts it was set from, with dates and authors, and every question the board drafted. Filter by **Struck** to read each struck question with the blind examiner's answer, its probability and the line it came from.
3. **Sit it**: press **Sit the paper**. Answer one question wrong on purpose (a confident wrong name or number) and watch it fade: the marker's three checks settle and the line you forgot is quoted back with the part you needed marked. "I don't remember" (or Esc) is always there.
4. **The transcript**: when you finish, the share of the reading you kept, marks per source, what stuck and what faded, the class average, and one faded question to resit tomorrow morning.
5. **Set your own paper**: [desk26.netlify.app/new](https://desk26.netlify.app/new). Paste three links you read this year (or drop a Kindle `My Clippings.txt`), press **Set the paper** and watch the board work live: each piece read, two questions drafted, each one answered blind by another provider's model, struck or kept. It takes under a minute and costs about 0.3 to 0.4 credits.

## Where AI Gateway does the work

Every call goes through Netlify AI Gateway from Netlify Server code; the SDKs pick up the gateway's credentials, so there are no keys in the repo.

| What | Where | Model |
|---|---|---|
| Draft two questions per piece, each with the exact supporting line (forced tool use) | `server/board.ts` `draft`, called from `server/paper.ts` | Anthropic `claude-haiku-5-5` |
| Answer every question without the text | `server/board.ts` `answerBlind` | OpenAI `gpt-6-luna` |
| Judge whether the blind answer states the key fact; strike it if so | `server/board.ts` `judgeBlind` (one predicate) | OpenAI Decisions API |
| Mark a sitter's answer: three checks in one call, turned into kept, partly or faded | `server/board.ts` `mark`, `server/verdict.ts`, `server/marking.ts` | OpenAI Decisions API |

The gateway is chosen in `netlify/server/index.ts`. Every call's tokens and cost are written to the ledger in `server/budget.ts`, which closes the desk for new papers before the month's cap.

## What's real

- Every number and question on the landing comes from the run that set Netlify's paper through the gateway (16 drafted, 3 dropped by the no-model checks, 5 struck, 8 on the paper, 0.68 credits). The page reads them from the live API, with a build-time copy of the same response for first paint ([`scripts/snapshot-netlify.ts`](scripts/snapshot-netlify.ts)).
- The twelve cards are real Netlify posts and changelog entries from 2026, linked to netlify.com.
- The marker was checked against 28 answers written down before tuning; the results files are in [`eval/`](eval/) and the tables in the [README](README.md#how-marking-is-checked) are generated from them. The cases file, [`eval/marking-cases.json`](eval/marking-cases.json), contains answers to Netlify's 2026 exam: sit it first.

## Limits

- Local development runs a scripted board: the gateway only answers deployed sites.
- Goodreads papers are set from the examiner's knowledge of the book and can't check that you read it; those questions say so.
- The Decisions API is in beta, and the marker still reads some incomplete answers as wrong (see the eval table).
- A paper reads up to eight pieces.
- [`eval/marking-cases.json`](eval/marking-cases.json) contains right answers to Netlify's exam. Sit it before you open that file.
