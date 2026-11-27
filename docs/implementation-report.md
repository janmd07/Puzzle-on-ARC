# Puzzle on ARC: implementation report (update 3)

## Fixes in this round

| Fix | Status |
| --- | --- |
| Branding is Puzzle on ARC in the page title, social metadata, header, home hero, game screen, results screen, share text, wallet app name, daily-challenge signature message, README and AGENTS.md | Done. Verified in the served HTML title and a server render of the app: new name present, old name absent |
| cirBTC and Circle logos from your upload | **Blocked.** The files do not exist anywhere in the project or sandbox (searched the project, `context/`, `public/`, and the whole filesystem). I did not generate replacements |
| Six tiles displayed and playable | Verified by tests (see below), except the two official logo images |
| Arc Testnet integration review | Verified up to, but not including, a real transaction (see below) |

## Logos: what is needed

The tile code already loads `public/logos/cirbtc.png` and `public/logos/circle.png`. Both files are missing, so those two tiles show the marked placeholders. Re-attach the two images to a new message as file uploads (not pasted into the text), or add them at those exact paths in the Code panel. No code change is needed after that. USDC, EURC, ETH and Arc were not touched.

## Six game assets

- A test confirms exactly six kinds in the order USDC, EURC, cirBTC, ETH, Circle, Arc, and that each renders a tile labelled with its name.
- A test plays 30 seeded games: all six kinds appear on boards and all six get matched and cleared during play.
- The cirBTC and Circle tiles reference the two logo paths above.
- Not verified: how the tiles look. No browser could run in this sandbox (the browser needs system libraries that cannot be installed here), so I did not see the preview or the logo artwork.

## Arc Testnet integration

Checked live against the deployed contract (`tests/verify-onchain.ts`, sends no transaction):

- The RPC reports chain ID 5042002 and the contract has code at the deployed address.
- The signer the server uses equals the contract's authorized signer.
- The server replays a real 60-move game and returns the same score as the client.
- The contract accepts that signed score when simulated from the right wallet, rejects an inflated score, and rejects the signature from a different wallet.
- The indexer is caught up with the chain head and shows 0 accepted scores.
- Explorer links are built from the Arc Testnet explorer base; the format is checked, but no real transaction link exists yet.
- A first run of this script reported two failures because the script could not decode the contract's error names; after I fixed the script, two further runs passed. The contract itself was not changed.

Verified by unit tests only: the transaction states (success only on a mined receipt with status success), share text (no transaction claims before confirmation), wrong-wallet detection logic.

Not verified:
- A real wallet connection, network switch prompt, and signing prompt (no browser or wallet here).
- A real submit transaction, its receipt, the explorer page for it, and the leaderboard picking it up. This is the one end-to-end path still unproven.

## Contract

Not changed and not redeployed. No change is needed. Its source still says "Puzzle on ARC" in one comment line; I left it alone because editing the source would make the deployed contract's source differ from the file. I'd fix it with the next deployment.

## Checks run

- `bun test tests`: 42 passed, 0 failed.
- `bun run check` (lint and typecheck): 0 errors, 0 warnings.
- `bun run build`: succeeded (one chunk over 500 kB, a size warning).
- `forge test` was run last round (84 passed) and the contract has not changed since.

## Remaining blockers

1. The two logo files.
2. One real score submission from your wallet to prove the transaction, receipt and leaderboard path. Your wallet needs a little testnet USDC for fees ("Get test USDC" in the sidebar). If you want, I can fund a throwaway test wallet with the faucet and submit one myself; I need your OK for that.
3. A visual check in a real browser, including phone width and sound.

## Update 4: real end-to-end submission on Arc Testnet (verified)

A throwaway wallet (key generated in the sandbox, never shown, deleted afterwards) was funded with official faucet USDC (20 USDC). One full 60-move Classic game was played, validated by the score server, and submitted to the deployed contract (`tests/e2e-submit.ts`).

- Test wallet: `0x2c0ceC600Baea62f5fe6A20b6bC2170ae20D8206`
- Final score: 9,085 (client and server replay agree)
- Session: `0xbf36755e02351692d051f3a49065c8a7e9c7e9d59633339b458c4e4901134bdc`
- Transaction: `0x6c60bdf7cb10d1ea75499264aa6f92011d4f40922f5696cbd6e24714bd4339c1` (block 73137244)
- Explorer: https://explorer.testnet.arc.io/tx/0x6c60bdf7cb10d1ea75499264aa6f92011d4f40922f5696cbd6e24714bd4339c1
- Receipt status: success
- Explorer page loads (HTTP 200) and its API reports status ok, sent to the contract address
- Contract state: the wallet's onchain personal best for Classic is 9,085
- Leaderboard: the indexer picked up the event; the score appears at rank 1 in Global, and in Today / Classic, with the same transaction hash; the profile shows 1 accepted submission and unlocks First Match, Combo Master, Token Master, Arc Champion and Onchain Pioneer

Still not verified: the browser UI path (wallet prompt, results screen states) because no browser can run here.

## Update 5: browser verification and MVP readiness

Verified in headless Chromium (real browser, built app, mocked wallet; screenshots inspected). The mocked wallet signs nothing and no transaction was sent. The "pending / failed / confirmed" receipts for the mock hash were fabricated in the browser only; the real onchain evidence is Update 4.

Desktop flow (34/34 checks): wallet connect, auto-switch request to Arc Testnet, unsupported-network banner and Switch button, six categories rendered, board order equal to the seeded engine board, invalid swap reversed, 60 real clicks, HUD score equal to engine and server, results screen, states Ready / Awaiting wallet / Cancelled / Failed (reverted) / Pending / Confirmed, explorer link, share text only after confirmation, leaderboard (real indexed 9,085 row, explorer link, search, empty states), profile of the real test wallet, sound and animation toggles.

Responsive (36/36 checks): tablet 820, mobile 375, small desktop 1024. No horizontal overflow on any page, board first, sidebar below, touch swipe and mouse drag both play a move, header controls at least 40px, reduced-motion honoured.

Bugs found by the browser tests and fixed:
- A reverted transaction would have stayed on "Transaction pending" forever (wagmi's receipt hook throws on a reverted receipt). The receipt is now read with viem directly, so a revert shows "Transaction failed".
- The tablet width overflowed horizontally (desktop navigation too wide below 1024px); it now switches at 1024px.
- Arc tile artwork was dark on a dark tile; the tile surface is now light (the Arc logo itself is unchanged).
- Results action buttons wrapped and squashed icons; now a 2x2 grid.
- Logo button was under 44px wide on small screens.

Still unverified or blocked:
- cirBTC and Circle official logos: files not available (see above). Placeholders still shown.
- A real wallet extension (MetaMask or Coinbase Wallet) and a real wallet-signed transaction through the browser UI.
- Sound (no audio device), real mobile devices, and Safari or Firefox.
- Daily Challenge and Time Attack full runs through the UI (the engine and server paths are tested; the UI paths are the same code but were not played end to end).
- Leaderboard pagination with more than one page (only one real score exists).
- Branding: settled as "Puzzle on ARC" (final decision from the owner); the earlier alternate name was removed from the app.

## Update 6: final branding correction

The product name is "Puzzle on ARC" everywhere: page title, description and social title, header, home hero, game screen, results screen, share text, wallet app name, daily-challenge signature text, server messages, README, AGENTS.md and this report. Code identifiers that name the deployed contract (`ArcMatch36Score`, `contracts/ArcMatch36Score.sol`) are unchanged on purpose: renaming them would change the deployed contract's source, and they are not user-facing branding.

The cirBTC and Circle official logo files are still not in the project (`public/logos/` is empty). Marked placeholders remain; both files are still required at `public/logos/cirbtc.png` and `public/logos/circle.png`.

Final checks after the branding change: lint 0 errors, typecheck clean, 42 tests pass, production build succeeds, browser title and social title read "Puzzle on ARC", no "ARC MATCH" text remains in the source, built pages or docs, desktop browser flow 34/34, responsive flow 36/36. The header brand now also shows on 360px phones.

## Update 7: production deployment preparation (Vercel frontend + separate score server)

Diagnosis of the two production errors:
1. "Score contract address is not configured": the address lived only in the sandbox `.env`, which is ignored by Git and not part of a Vercel build. It is now committed in `.env.production` (public value only).
2. "Score server is not reachable": the frontend called `/api`, which in development is a Vite proxy to a local server. A Vercel deployment has no such server.

Changes: the frontend reads `VITE_API_BASE_URL` (falls back to `/api`); the score server supports `CORS_ORIGINS` and `DATA_DIR`; added `.env.example`, `.env.production`, `vercel.json`, `Dockerfile`, `.dockerignore`, a `start` script, `docs/deployment.md`, and a test that the frontend ABI equals the deployed contract ABI. The score server is deliberately not converted to serverless functions (see docs/deployment.md).

Verified in this sandbox:
- Arc Testnet RPC reports chain ID 5042002 and the contract at `0x9a84014cf4fa85267486c714efe3e39afa142b06` has bytecode.
- Frontend ABI matches the deployment record (8 tests).
- A clean checkout build (no `.env`) embeds the contract address from `.env.production`, embeds the API URL, and contains no secret variable names.
- The score server started in production mode on a different port and data folder; `/health` returns the signer, contract and chain ID; CORS preflight is allowed for the configured origin and a `*.vercel.app` pattern, and refused for other origins.
- The full browser flow (35/35 checks) ran against a production build served from one origin and a score server on another: wallet connect, Arc Testnet detection, Classic game with 60 real clicks, server replay validation and signed authorization, results states, leaderboard reads of the real indexed 9,085 score (fresh index from the deployment block), profile. All 27 API calls went to the configured server origin.

Not done (needs your accounts): deploying the score server to a host, setting `VITE_API_BASE_URL` / `CORS_ORIGINS` / `SCORE_SIGNER_PRIVATE_KEY` there, redeploying Vercel, and testing the public URL. The Dockerfile has not been built here. No new onchain transaction was sent.

## Update 8: Vercel-native backend (replaces the separate score server)

The long-running Bun server, its JSON files, its Dockerfile and the self-hosting guide were removed. The API now runs as one Vercel Function with PostgreSQL state and a Vercel Cron indexer. See docs/deployment.md for architecture, plan limits, variables and the manual steps (Neon integration, environment variables, redeploy).

Verified in this sandbox (real PostgreSQL 18, real Arc Testnet RPC, no Vercel account):
- Unit and database tests: migrations (idempotent, concurrent), concurrent session consumption, replay protection, forged scores, daily one-per-wallet-per-day under concurrency, signature binding, persistent rate limits, indexer cursor, idempotency, failure recovery, lock safety, cron authorization, API validation, CORS, health, full game flow with profile and achievements.
- A Node-runtime check compiles the API to plain ES modules and runs it in separate Node processes: a session created by one process was validated by another, the leaderboard read the real 9,085 score and transaction hash from Arc Testnet starting at the deployment block, and the cron route enforced its secret.

Not verified: an actual Vercel deployment, the Neon integration, the Vercel Cron invocation, and the public URL, because they need your Vercel account.

## Update 9: score submission audit and fix

Full report: [docs/score-submission-report.md](score-submission-report.md). Summary: pre-flight simulation, gas headroom, named contract errors, duplicate protection, safe retry, a "verified scores waiting" panel backed by new API routes, chain-only transaction lookup, and unlimited Classic and Time Attack play. 121 tests pass; real Arc Testnet runs with throwaway wallets confirmed Classic, Time Attack, Daily, retry after failures, pending recovery and duplicate protection. Not yet committed or deployed.

