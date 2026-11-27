# Puzzle on ARC

A 6x6 match-3 arcade game where you clear USDC, EURC, cirBTC, ETH, Circle and Arc tiles, then record your score on the Arc blockchain. Players get a results screen, share cards, achievements, a profile, and leaderboards by day, week, month and mode. Pick Classic (60 moves), Time Attack (90 seconds) or the Daily Challenge (same board for everyone, one run per wallet per day).

Classic and Time Attack have no play limit: play as many games as you like and put every completed, verified score on Arc. If a transaction is cancelled or fails, the verified score is kept. It shows up under "verified scores waiting" on the Play page, and you can submit it later without playing again. Submitting a score that is already on Arc is detected and nothing is sent twice. The Daily Challenge keeps its rule of one scored run per wallet per day.

Built with [Arc Studio](https://studio.arc.io)

## Tech stack

- React 18, Vite, TypeScript, Tailwind CSS, Framer Motion
- wagmi, viem and ConnectKit for wallets (MetaMask, Coinbase Wallet, other injected wallets)
- A Bun score server that checks each finished game, signs an approval for the score, and indexes accepted scores from the contract for leaderboards and profiles
- Solidity (Foundry) score contract on Arc Testnet

## Development

Prerequisites: [Bun](https://bun.sh), [Foundry](https://getfoundry.sh) (only for the contract), and a PostgreSQL database.

```bash
bun install
cp .env.example .env     # then fill in the values (see below)
bun run server           # local API on :3001 (applies database migrations on first request)
bun run dev              # app on :5173, proxies /api to the local API
```

### Environment variables

`.env.example` lists every variable. Names only are listed here.

Browser (public, build time):
- `VITE_SCORE_CONTRACT_ADDRESS`: address of the deployed score contract. Committed for production builds in `.env.production`.
- `VITE_API_BASE_URL`: where the API lives. Defaults to same-origin `/api`.

Score API (server only, never exposed to the browser):
- `DATABASE_URL`: PostgreSQL connection string.
- `SCORE_SIGNER_PRIVATE_KEY`: private key of the wallet that signs score approvals. Its address must match the signer set on the contract.
- `VITE_SCORE_CONTRACT_ADDRESS`: the API reads the same contract address at runtime.
- `CRON_SECRET`: protects the scheduled indexing endpoint.
- `INDEX_START_BLOCK`: block where indexing starts (the contract's deployment block).
- `RPC_URL_Arc_Testnet`: optional, your own RPC URL for indexing.
- `CORS_ORIGINS`: optional, only when the site and API are on different origins.
- `RPC_PROXY_BASE_URL`, `RPC_PROXY_TOKEN`, `RPC_PROXY_CHAINS`: optional, provided by Arc Studio. When present they are used to read Arc Testnet.

### Production deployment

Everything runs on Vercel: the static site, the API as Vercel Functions under `/api`, PostgreSQL from the Neon integration in the Vercel Marketplace, and a Vercel Cron Job for indexing. Step-by-step setup is in [docs/deployment.md](docs/deployment.md).

### Build and test

```bash
bun run build            # production build of the app
bun run test             # engine, replay, leaderboard, API and database tests (needs PostgreSQL)
bun run db:migrate       # apply database migrations (also applied automatically by the API)
bun run contracts:build  # compile the contract
bun run contracts:test   # contract tests
bun run check            # lint and typecheck
```

### Real-chain tests (throwaway wallets only)

Scripts in `tests/` and `tests/browser/` play real games and send real transactions on Arc Testnet. They need a throwaway test wallet whose key sits in a file outside the repository (set `KEYFILE`), funded from the Arc Testnet faucet. Never use a personal wallet. They are not part of `bun run test`.

- `tests/prod-submit.ts`, `tests/prod-improve.ts`: play against a live API and submit scores.
- `tests/daily-check.ts`: Daily Challenge rules against the API and the contract.
- `tests/live-find-tx.ts`: finds a score's transaction from the chain alone.
- `tests/browser/prod-wallet.ts`: full browser run with a signing wallet, including cancelled, failed and retried submissions and recovery of unsent scores.

### Deploying the contract yourself

`contracts/script/DeployArcMatch36Score.s.sol` deploys the contract. Set `OWNER` and `SIGNER`, then run it with `forge script ... --broadcast` from your own wallet.

### Official token artwork

The Circle tile uses the official logo in `public/logos/circle.png`, shown exactly as supplied. The cirBTC tile still shows a clearly marked placeholder until the official file is added at `public/logos/cirbtc.png`; do not treat that placeholder as official branding. The USDC, EURC, ETH and Arc tiles use the icon library's marks.

## Network and deployment (Arc Testnet)

Network fees are paid in USDC; use a testnet faucet to get some. Playing never needs a transaction. Only submitting a final score does.

| Item | Value |
| --- | --- |
| Network | Arc Testnet, chain ID 5042002 |
| RPC | https://rpc.testnet.arc.io |
| Explorer | https://explorer.testnet.arc.io |
| Score contract | `0x9a84014cf4fa85267486c714efe3e39afa142b06` ([view](https://explorer.testnet.arc.io/address/0x9a84014cf4fa85267486c714efe3e39afa142b06)) |
| Authorized score signer (public address) | `0x6e09dB76CAF8508cA3c1C4D72Cf00513dA3E0650` |
| Deployment transaction | `0xc7e676dc259623b2d1e69bf84b9991bf87b634e6d70ae3cf099199b2aae41ceb` |

The contract owner is the shared Arc Studio platform deployer wallet, so the owner functions (pause, signer rotation, score caps) cannot be used from your own wallet. Redeploy from your own wallet for any real use. Mainnet is not configured.
