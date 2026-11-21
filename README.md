# Puzzle on ARC

A 6x6 match-3 arcade game where you clear USDC, EURC, cirBTC, ETH, Circle and Arc tiles, then record your score on the Arc blockchain. Players get a results screen, share cards, achievements, a profile, and leaderboards by day, week, month and mode. Pick Classic (60 moves), Time Attack (90 seconds) or the Daily Challenge (same board for everyone, one run per wallet per day).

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

### Deploying the contract yourself

`contracts/script/DeployArcMatch36Score.s.sol` deploys the contract. Set `OWNER` and `SIGNER`, then run it with `forge script ... --broadcast` from your own wallet.

### Official token artwork (two files still required)

The cirBTC and Circle tiles are meant to use the official logos, which have not been added yet. Until `public/logos/cirbtc.png` and `public/logos/circle.png` exist, those two tiles show clearly marked placeholder marks. Do not treat the placeholders as official branding. The USDC, EURC, ETH and Arc tiles use the icon library's marks.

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
