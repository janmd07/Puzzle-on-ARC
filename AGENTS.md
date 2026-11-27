# Puzzle on ARC

> Built with Arc Studio - money-powered apps in minutes

This is the **project memory** - what Arc Studio remembers about building this app. It helps future agents (or humans) understand and extend the project.

---

## What This App Does

6x6 match-3 game (Classic, Time Attack, Daily Challenge). Scores are replayed and signed by a Bun score server (`server/index.ts`, `bun run server`, port 3001, Vite proxies `/api`), then submitted by the player to `ArcMatch36Score` on Arc Testnet.

Architecture notes:
- `src/game/` is the deterministic engine (seeded RNG). The browser and the server import the same code, so the server replays moves to recompute the score. Never use Math.random or clocks in it. Tile kind order (USDC, EURC, cirBTC, ETH, Circle, Arc) is part of the seed contract.
- Contract authorizes via EIP-712 `ScoreAuthorization` signed by `SCORE_SIGNER_PRIVATE_KEY` (in `.env`, never print it). Daily start requires a free wallet signature (prevents someone burning another wallet's daily run).
- The Circle tile shows the official `public/logos/circle.png` (supplied by the user via GitHub). The cirBTC tile loads `public/logos/cirbtc.png` and falls back to a marked placeholder until that official file is provided. Never redraw or approximate the logos.
- Leaderboards/profiles come from `server/indexer.ts` (reads ScoreSubmitted events from the deployment block into `server/data/index.json`), ranked by `server/leaderboard.ts`. Achievements come from `server/store.ts` player records (verified games) plus indexed events. Submission UI state is `src/blockchain/submissionState.ts`: success only on a mined receipt with status success.
- Moves must stay >= 500 ms apart (server replay rule), so animation timings in `useGame.ts` must not be shortened, even with animations off.

Deployed (Arc Testnet): `ArcMatch36Score` at `0x9a84014cf4fa85267486c714efe3e39afa142b06`. Owner is the shared platform deployer wallet (cannot be administered by the user; redeploy from your own wallet for production). Signer: `0x6e09dB76CAF8508cA3c1C4D72Cf00513dA3E0650`.
Mainnet was requested but not configured: the user must confirm the mainnet warning first.

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity 0.8.28 + Foundry. Sources in `contracts/`, unit tests in `contracts/test/*.t.sol`. Build with `bun run contracts:build` (`forge build`), test with `bun run contracts:test` (`forge test`).
- Wallet: injected (MetaMask, etc.)
- Chain: Arc Testnet (Chain ID: 5042002, imported from `viem/chains`)
- Token: USDC (6 decimals) (Address: 0x3600000000000000000000000000000000000000, Chain: Arc Testnet)
- Toasts: Sonner

## Key Files

- `src/App.tsx` - View routing (home, play, leaderboard, daily, how to play)
- `src/game/` - engine, replay, modes (pure TS, shared with server)
- `src/hooks/useGame.ts` - game controller and animation sequencing
- `server/index.ts` - session, replay validation, EIP-712 signer
- `contracts/ArcMatch36Score.sol` - score contract; tests in `contracts/test/`; `tests/` has engine tests
- `src/components/` - UI components
- `src/config.ts` - wagmi config (chains, connectors, transports)

## Share links

- Starter apps already ship `getShareBase`, `buildShareLink` and `installShareSync` in `src/lib/share.ts`; import them instead of rewriting them.
- Keep shareable state in the URL path or query, not in the `#fragment`.
- Never put a secret (private key, claim secret, seed phrase, session token, API key) in the URL path or query, encoded or not: every in-app path and query is mirrored to the visitor's studio.arc.io address bar and browser history and reaches servers. A bearer claim secret goes only in the `#fragment` appended to the share link (`` `${await buildShareLink('/claim')}#${secret}` ``) and is read from `location.hash` on load. A link to the app's own share URL shown inside the app must be copy-only or open in a new tab with `target="_blank" rel="noopener noreferrer"`.
- Build every link a user copies or sends with `buildShareLink()` from `src/lib/share.ts`.
- Keep the `installShareSync()` call in `src/main.tsx` when editing it; it keeps the Studio address bar in step with in-app navigation.
- Navigate inside the app with relative links.

## To Run

```bash
bun install
bun run dev
```

## Production deployment
- Everything runs on Vercel: static site, API as one Vercel Function (`api/index.ts` -> `server/handler.ts`), PostgreSQL from the Neon Marketplace integration, Vercel Cron (`/api/cron/index`) for indexing. No separately hosted server. Details in `docs/deployment.md`.
- State lives only in PostgreSQL (`db/migrations/index.ts`, applied automatically). `bun run server` is a local-development wrapper around the same handler.
- Relative imports in `api/`, `server/`, `db/` and `src/game/` use `.js` suffixes so they load in Node ESM on Vercel. Keep that convention for any file the API imports.
- `.env.production` is committed on purpose and holds only public values. `.env.example` lists names only. Never put secrets in `VITE_` variables.
- Visual layer: `Background.tsx` (fixed, behind everything) and `FloatingTokens.tsx` (home page only) are decorative, `pointer-events-none`, and animate transform/opacity only. Never give `body` a background in `index.css`: it paints above negative z-index layers and hides the whole backdrop. Honor `html[data-motion='off']` and `prefers-reduced-motion` for every new animation.

## Score submission (do not weaken)
- `useScoreSubmission` (`src/blockchain/submitScore.ts`) simulates `submitScore` against the chain BEFORE the wallet opens, estimates gas (with headroom, passed to the wallet), checks the USDC fee balance, then sends. Contract errors are decoded by name because the ABI in `src/lib/contract.ts` carries the contract's custom errors.
- `describeError` walks the whole cause chain. Gotcha: viem words EVERY `writeContract` failure as "The contract function ... reverted with the following reason: <wallet text>", so the word "reverted" alone is not a contract revert. Only an RPC `execution reverted` answer (code 3) or a decoded error name is.
- Never send a score that is pending or confirmed. A score already on-chain is recognised (contract answers `SessionAlreadySubmitted`) and its transaction is found with `findSubmissionTx` (chain only, no index needed).
- A verified score is never lost: the server keeps every validated session. `GET /api/pending/:address` lists the ones not on-chain, `POST /api/session/:id/submit` with no moves re-issues the approval, and `PendingScores` shows them on the Play page.
- Classic and Time Attack have no submission limit. Only unfinished (never verified) sessions are capped per wallet and the oldest are dropped. Daily keeps one session per wallet per day.
- Tests that send transactions use throwaway wallets with the key in a file outside the repo (`KEYFILE`). Never a personal wallet, never commit a key.
- Every push to `main` auto-deploys on Vercel. Add `[skip deploy]` to the commit message to hold a push back (`ignoreCommand` in `vercel.json`). Do not push to `main` without telling the user it will deploy, unless the message carries that marker.
