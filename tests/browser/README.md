# Browser checks

Headless Chromium checks driven by Playwright, using a mocked EIP-1193 wallet (no real keys).
They need `playwright-core` plus its Chromium, which are not project dependencies:

    bun add -d playwright-core && bunx playwright-core install chromium-headless-shell
    bun run build && bunx vite preview --port 4173 --host 127.0.0.1 &
    bun run server &
    bun run tests/browser/flow-desktop.ts
    bun run tests/browser/flow-responsive.ts

The wallet is a mock and the "pending / failed / confirmed" receipts are fabricated by intercepting the RPC for
mock hashes only. These runs check the UI states. They do not prove anything onchain.
