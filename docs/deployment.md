# Puzzle on ARC: Vercel deployment

The whole app runs on Vercel and one Arc Testnet contract.

| Part | Where it runs |
| --- | --- |
| Website (Vite build) | Vercel static hosting |
| Score API (`/api/*`) | One Vercel Function, `api/index.ts` (Node.js runtime) |
| Database | PostgreSQL from the Neon integration in the Vercel Marketplace |
| Leaderboard indexing | Vercel Cron Job calling `/api/cron/index`, plus a small catch-up step on reads |
| Contract | Existing `ArcMatch36Score` on Arc Testnet (chain 5042002). Not redeployed. |

Nothing runs on Render, Railway, Fly.io or any always-on server. State is in PostgreSQL only: sessions and moves, signed authorizations, accepted scores, player records, achievements, the indexer cursor and rate limits. Schema migrations apply automatically on the first request after a deploy (`bun run db:migrate` does the same by hand).

## Plan limits that shaped the design

From Vercel's documentation (checked while building this):
- Cron Jobs on the Hobby plan run at most once per day, with hour-level timing. On Pro the minimum interval is one minute. A cron expression more frequent than the plan allows fails the deployment.
- Vercel Functions on Hobby run up to 300 seconds. This project sets 60 seconds for the API and keeps each cron run under about 50 seconds.

So `vercel.json` schedules the indexer once a day (`0 4 * * *`), which works on every plan. Because a daily job alone would leave the leaderboard stale, every leaderboard, recent-scores and profile read also runs a small bounded catch-up (at most 3 block ranges, only if the last run was more than 10 seconds ago). The cron job remains the backstop that finishes any long backfill. On a Pro plan you can change the schedule to `*/5 * * * *`.

## Environment variables

Set these in Vercel: Project, Settings, Environment Variables (Production and Preview). Only `VITE_` variables reach the browser, and none of them is secret.

| Name | Where | Secret | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | API | yes | Added automatically by the Neon integration (use the pooled connection string it provides). |
| `SCORE_SIGNER_PRIVATE_KEY` | API | yes | The existing trusted signer's key. Mark it Sensitive. Its address must equal the contract's authorized signer. |
| `CRON_SECRET` | API | yes | 32+ random letters and digits. Vercel sends it as `Authorization: Bearer ...` to the cron route. |
| `VITE_SCORE_CONTRACT_ADDRESS` | build and API | no | Existing contract address. Also committed in `.env.production` for the build; the API reads it at runtime, so set it in Vercel too. |
| `INDEX_START_BLOCK` | API | no | The contract's deployment block. Recommended. If unset the API reads it from the committed deployment record; if neither works it refuses to index rather than guess. |
| `RPC_URL_Arc_Testnet` | API | maybe | Optional: your own RPC URL. Without it the public RPC is used, which rate-limits. |
| `VITE_API_BASE_URL` | build | no | Already `/api` in `.env.production` (same origin). Only change it to host the API elsewhere. |
| `CORS_ORIGINS` | API | no | Not needed for same-origin. Only set it if another site calls the API. |

The signer key lives in the sandbox `.env`. Copy it from there into Vercel yourself. Never paste it in chat or commit it.

## Manual setup, step by step

1. Get the code to Vercel: push this repository to GitHub and import it, or use the existing `puzzle-on-arc` project. (Framework preset: Vite. Build command `bun run build`, output `dist`. The defaults work.)
2. Create the database: Vercel Dashboard, your project, Storage, Create Database, choose Neon (Postgres) from the Marketplace, accept the terms, and connect it to the project for Production and Preview. This adds `DATABASE_URL`.
3. Add the other variables from the table: `SCORE_SIGNER_PRIVATE_KEY`, `CRON_SECRET`, `VITE_SCORE_CONTRACT_ADDRESS`, `INDEX_START_BLOCK`, and optionally `RPC_URL_Arc_Testnet`.
4. Redeploy. Environment variables apply only to new deployments, and `CRON_SECRET` is captured at build time.
5. Check Settings, Cron Jobs: `/api/cron/index` should be listed.
6. Verify (replace the URL if yours differs):
   - `https://puzzle-on-arc.vercel.app/api/health` returns `ok: true`, the signer address, the contract and chain 5042002. A 503 lists the missing variable names.
   - `https://puzzle-on-arc.vercel.app/api/status` shows the indexer cursor and blocks remaining.
   - Open the site: both red banners should be gone, and a Classic game should start.
   - Optional, trigger indexing by hand: `curl -H "Authorization: Bearer $CRON_SECRET" https://puzzle-on-arc.vercel.app/api/cron/index`.

## How the security rules are enforced

- The server replays every move with the shared game engine and computes the score itself. A score sent by the browser is ignored.
- A session belongs to the wallet that started it, and the signed authorization names that wallet. The contract also checks the caller.
- One request at a time can claim a session (a compare-and-set update in PostgreSQL). A finished session never validates again; asking again returns the stored result. Concurrent submissions, replays with different moves and forged scores are covered by tests.
- Daily Challenge allows one session per wallet per UTC day through a unique database index, and the contract enforces one accepted submission per wallet per day.
- The indexer moves its cursor only in the same transaction that stores the events, holds a lock while running, and rolls back if it lost the lock. It never skips blocks, never starts at block 0, and records failures.
- `/api/cron/index` answers 401 unless the exact `CRON_SECRET` is sent, and stays closed if the secret is not set.
- All SQL uses parameters. Rate limits are stored in PostgreSQL (client addresses are hashed), so they hold across function instances.

## Known limits

- The leaderboard loads all indexed score events for each request. That is fine at testnet scale; add SQL aggregation if the number of scores grows large.
- The public Arc RPC rate-limits bursts. Measured here: 10,000-block ranges succeed and 50,000-block ranges fail, and a burst of about 57 quick requests was throttled. The indexer waits and resumes later instead of failing. Set `RPC_URL_Arc_Testnet` for steadier indexing.
- Smart-contract wallets that cannot produce a plain message signature cannot start a Daily Challenge.
- Vercel preview deployments share the database connected to Preview. Use Neon branching if you want them isolated.

## API routes added for reliable score submission

- `GET /api/pending/<wallet>`: verified scores for that wallet that are not on-chain yet (used by the "verified scores waiting" panel).
- `GET /api/session/<sessionId>`: where a session stands, including its transaction once the indexer has seen it.
- `POST /api/session/<sessionId>/submit` with `{"moves": []}` on an already verified session returns the stored score with a fresh signed approval. It never changes the score.

All three are covered by the database tests. They need no new environment variables.

## Pushing without deploying

The Vercel Git integration deploys every push to `main`. To push a commit and hold the deployment back, put `[skip deploy]` anywhere in the commit message. `vercel.json` has an `ignoreCommand` that cancels the build when it finds that text; commits without it deploy as usual. To deploy a held-back commit later, push a new commit without the marker, or run `vercel deploy --prod` from the project folder.

