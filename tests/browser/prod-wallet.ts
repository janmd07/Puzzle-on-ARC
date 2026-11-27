/**
 * Plays real games through the REAL site in a headless browser, with an EIP-1193 provider that signs
 * with a throwaway key kept in Node (never in the page, never printed). The provider behaves like an
 * injected wallet: it estimates gas and fees against Arc Testnet, signs, broadcasts, and returns the hash.
 *
 *   BASE=https://puzzle-on-arc.vercel.app KEYFILE=/path/to/throwaway.key GAMES=0,0,1 bun run tests/browser/prod-wallet.ts
 *
 * GAMES: comma list of modes (0 Classic, 1 Time Attack). Needs playwright-core and Chromium (see /tmp/pw).
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, formatGwei, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { chromium } from 'playwright-core'
import { CELLS, COLS, applyMove, createGame, type GameState } from '../../src/game/engine'

/** A throwaway wallet key kept in a file outside the repository. Never a personal wallet. */
function requiredKeyFile(): string {
  const f = process.env.KEYFILE
  if (!f) throw new Error('Set KEYFILE to a file holding a throwaway test wallet key (outside the repo).')
  return f
}
const BASE = process.env.BASE ?? 'https://puzzle-on-arc.vercel.app'
const GAMES = process.env.GAMES === 'none' ? [] : (process.env.GAMES ?? '0').split(',')
const account = privateKeyToAccount(readFileSync(requiredKeyFile(), 'utf8').trim() as Hex)
const rpc = createPublicClient({ chain: arcTestnet, transport: http(arcTestnet.rpcUrls.default.http[0]) })
const SH = process.env.SHOTS ?? '/tmp/pw/shots/'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let fails = 0
const check = (n: string, ok: boolean, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  ' + d : ''}`); if (!ok) fails++ }
const NAMES = ['USDC', 'EURC', 'cirBTC', 'ETH', 'Circle', 'Arc']

/** Wallet side, in Node. Mirrors what an injected wallet does for each request. */
const trace: string[] = []
/** Faults applied to successive eth_sendTransaction calls: reject | rpc | oog (mined out-of-gas revert). */
const faults: string[] = []
async function walletRequest(method: string, params: unknown[] = []): Promise<unknown> {
  switch (method) {
    case 'eth_requestAccounts':
    case 'eth_accounts': return [account.address]
    case 'eth_chainId': return '0x4cef52'
    case 'net_version': return '5042002'
    case 'wallet_switchEthereumChain':
    case 'wallet_addEthereumChain': return null
    case 'wallet_getPermissions': return [{ parentCapability: 'eth_accounts' }]
    case 'wallet_requestPermissions': return [{ parentCapability: 'eth_accounts' }]
    case 'personal_sign': return account.signMessage({ message: { raw: params[0] as Hex } })
    case 'eth_sendTransaction': {
      const tx = params[0] as { from: Hex; to: Hex; data: Hex; value?: Hex; gas?: Hex }
      const fault = faults.shift()
      if (fault === 'reject') { trace.push('fault: user rejected'); throw Object.assign(new Error('User rejected the request.'), { code: 4001 }) }
      if (fault === 'rpc') { trace.push('fault: internal json-rpc error'); throw Object.assign(new Error('Internal JSON-RPC error.'), { code: -32603 }) }
      const gas = fault === 'oog' ? 60_000n : tx.gas ? BigInt(tx.gas) : await rpc.estimateGas({ account: tx.from, to: tx.to, data: tx.data })
      if (fault === 'oog') trace.push('fault: gas limit forced to 60000 (mined revert)')
      const fees = await rpc.estimateFeesPerGas()
      const nonce = await rpc.getTransactionCount({ address: account.address, blockTag: 'pending' })
      trace.push(`send gas=${gas} (${tx.gas ? 'from dapp' : 'wallet-estimated'}) maxFee=${formatGwei(fees.maxFeePerGas ?? 0n)}gwei tip=${formatGwei(fees.maxPriorityFeePerGas ?? 0n)}gwei nonce=${nonce}`)
      const signed = await account.signTransaction({ chainId: arcTestnet.id, type: 'eip1559', to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas, nonce })
      return rpc.sendRawTransaction({ serializedTransaction: signed })
    }
    default: return rpc.request({ method: method as never, params: params as never })
  }
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await ctx.exposeFunction('__wallet', async (method: string, params: unknown[]) => {
  try { return { ok: true, result: await walletRequest(method, params as unknown[]) } } catch (e) {
    const err = e as { code?: number; shortMessage?: string; message?: string }
    trace.push(`${method} FAILED: ${(err.shortMessage ?? err.message ?? '').slice(0, 160)}`)
    return { ok: false, code: err.code ?? -32603, message: err.shortMessage ?? err.message ?? 'error' }
  }
})
await ctx.addInitScript(`(() => {
  const listeners = {}
  window.ethereum = { isMetaMask: true,
    on(e, f) { (listeners[e] ||= []).push(f) }, removeListener(e, f) { listeners[e] = (listeners[e] || []).filter((x) => x !== f) },
    async request({ method, params }) { const r = await window.__wallet(method, params || []); if (r.ok) return r.result; const e = new Error(r.message); e.code = r.code; throw e } }
})()`)
const page = await ctx.newPage()
const problems: string[] = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message.slice(0, 200)))
page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text().slice(0, 220)) })
let seed = 0
let sessionId = ''
page.on('response', async (r) => { if (/\/api\/session$/.test(r.url().split('?')[0]) && r.request().method() === 'POST') { try { const j = (await r.json()) as { seed: number; sessionId: string }; seed = j.seed; sessionId = j.sessionId } catch { /* ignore */ } } })
const hud = (label: string) => page.evaluate((l) => { const el = [...document.querySelectorAll('div')].find((d) => d.textContent?.trim() === l && d.children.length <= 1 && d.nextElementSibling); return el?.nextElementSibling?.textContent ?? null }, label)
const labels = () => page.locator('[role=grid] [role=img]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))

console.log(`site ${BASE}  wallet ${account.address}  games ${GAMES.join(',')}`)
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.getByRole('button', { name: /Connect Wallet/i }).first().click()
await page.getByText('Browser Wallet').click()
await page.waitForTimeout(2500)
check('wallet connected', await page.getByText(new RegExp(account.address.slice(0, 6))).first().isVisible())

const results: { mode: number; score: number; hash: string }[] = []
const pendingScores: { mode: number; score: number }[] = []
const gameSessions: { sessionId: string; score: number; skipped: boolean }[] = []
/** Reads the result panel until it settles into one of the outcomes a player can see. */
async function waitOutcome(): Promise<string> {
  for (let i = 0; i < 900; i++) {
    const t = await page.evaluate(() => document.querySelector('[role=status]')?.textContent ?? '')
    if (/Transaction confirmed/.test(t)) return 'confirmed'
    if (/You cancelled/.test(t)) return 'cancelled'
    if (/Transaction failed/.test(t)) return /mined but the contract rejected/.test(t) ? 'mined-revert' : /Your wallet could not send/.test(t) ? 'wallet-error' : /Not enough USDC/.test(t) ? 'no-funds' : 'failed'
    await sleep(200)
  }
  return 'timeout'
}
for (const [gi, spec] of GAMES.entries()) {
  const [modeText, optText = ''] = String(spec).split(':')
  const mode = Number(modeText)
  const opt = { skip: optText === 'skip', faults: optText && optText !== 'skip' ? optText.split('+') : [], expect: [] as string[] }
  const MAP: Record<string, string> = { reject: 'cancelled', rpc: 'wallet-error', oog: 'mined-revert' }
  opt.expect = opt.faults.map((f) => MAP[f])
  const tag = `game ${gi + 1} (${mode === 1 ? 'Time Attack' : 'Classic'})`
  if (gi === 0) await page.getByRole('button', { name: 'Play', exact: true }).first().click()
  else await page.getByRole('button', { name: /play again/i }).click()
  await page.waitForTimeout(600)
  if (gi === 0 || !(await page.locator('[role=grid]').count())) {
    await page.getByRole('radio', { name: mode === 1 ? /Time Attack/ : /Classic/ }).click()
    await page.getByRole('button', { name: mode === 1 ? /Start Time Attack/i : /Start Classic/i }).click()
  }
  await page.locator('[role=grid] [role=img]').first().waitFor({ timeout: 20000 })
  await page.waitForTimeout(1500)
  let g: GameState = createGame(seed)
  const board = (await page.locator('[role=grid]').boundingBox())!
  const inner = { x: board.x + 8, y: board.y + 8, w: board.width - 16, h: board.height - 16 }
  const click = (i: number) => page.mouse.click(inner.x + ((i % COLS) + 0.5) * (inner.w / 6), inner.y + (Math.floor(i / COLS) + 0.5) * (inner.h / 6))
  const startedAt = Date.now()
  for (let n = 0; ; n++) {
    if (mode === 0 && n >= 60) break
    if (mode === 1 && Date.now() - startedAt > 87_000) break
    let best: { a: number; b: number; gain: number } | null = null
    for (let i = 0; i < CELLS; i++) for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
      const r = applyMove(g, i, j)
      if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
    }
    if (!best) break
    await click(best.a); await sleep(120); await click(best.b)
    g = applyMove(g, best.a, best.b).state
    const want = g.board.map((t) => NAMES[t.kind])
    const t0 = Date.now()
    let settled = false
    while (Date.now() - t0 < 8000) { const l = await labels(); if (l.length === 36 && l.every((x, i) => x.startsWith(want[i]))) { settled = true; break } await sleep(150) }
    if (!settled) { console.log(`   move ${n + 1} did not settle to the engine board; labels=${(await labels()).slice(0, 6).join(',')} want=${want.slice(0, 6).join(',')}`); await page.screenshot({ path: `${SH}pw-desync.png` }); throw new Error('desync') }
    // The game ignores input until its move animation ends. Classic shows that as Moves left dropping.
    if (mode === 0) { const t1 = Date.now(); while ((await hud('Moves left')) !== String(60 - (n + 1)) && Date.now() - t1 < 15000) await sleep(100) }
    await sleep(mode === 0 ? 150 : 650)
    if (n % 10 === 0) console.log(`   ${tag}: move ${n + 1} done at ${Math.round((Date.now() - startedAt) / 1000)}s, HUD moves left ${await hud('Moves left')}`)
  }
  console.log(`${tag}: played ${g.movesUsed} moves, engine score ${g.score}`)
  await page.getByRole('button', { name: /SUBMIT SCORE ONCHAIN/ }).waitFor({ timeout: 130_000 })
  const shown = await page.evaluate(() => document.body.innerText.match(/Score verified[\s\S]{0,40}/)?.[0] ?? '')
  check(`${tag}: server verified the score`, true, shown.replace(/\s+/g, ' ').slice(0, 60))
  await page.screenshot({ path: `${SH}pw-${gi + 1}-ready.png` })
  gameSessions.push({ sessionId, score: g.score, skipped: opt.skip })
  if (opt.skip) { pendingScores.push({ mode, score: g.score }); console.log(`${tag}: submission skipped on purpose (recovered from the pending list later)`); continue }
  faults.push(...opt.faults)
  const seen: string[] = []
  let outcome = ''
  for (let attempt = 0; attempt < 6 && outcome !== 'confirmed'; attempt++) {
    await page.getByRole('button', { name: /SUBMIT SCORE ONCHAIN|TRY AGAIN/ }).click()
    outcome = await waitOutcome()
    seen.push(outcome)
    if (outcome !== 'confirmed') await page.screenshot({ path: `${SH}pw-${gi + 1}-${outcome}-${attempt}.png` })
  }
  await page.waitForTimeout(500)
  const hash = (await page.locator('a[href*="/tx/0x"]').first().getAttribute('href').catch(() => null))?.match(/0x[0-9a-f]{64}/i)?.[0] ?? ''
  await page.screenshot({ path: `${SH}pw-${gi + 1}-confirmed.png` })
  check(`${tag}: outcomes ${seen.join(' > ')}`, outcome === 'confirmed' && JSON.stringify(seen.slice(0, -1)) === JSON.stringify(opt.expect), `expected ${[...opt.expect, 'confirmed'].join(' > ')}`)
  if (hash) {
    const rc = await rpc.getTransactionReceipt({ hash: hash as Hex }).catch(() => null)
    check(`${tag}: onchain receipt status success`, rc?.status === 'success', `${hash.slice(0, 12)}... block ${rc?.blockNumber}`)
    results.push({ mode, score: g.score, hash })
  }
  console.log('   wallet trace:', trace.splice(0).join(' ; '))
}
// ---- recovery: verified scores that were never submitted come back from the server, no replay.
// The tab is reloaded first, like a player who closed the page and came back later.
const reconnect = async () => {
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(1500)
  if (await page.getByRole('button', { name: /Connect Wallet/i }).first().isVisible().catch(() => false)) {
    await page.getByRole('button', { name: /Connect Wallet/i }).first().click()
    await page.getByText('Browser Wallet').click()
    await page.waitForTimeout(2000)
  }
  await page.getByRole('button', { name: 'Play', exact: true }).first().click()
  await page.waitForTimeout(800)
}
const expectRecover = pendingScores.length || Number(process.env.RECOVER ?? 0)
if (expectRecover) {
  await reconnect()
  const list = page.locator('section[aria-label="Verified scores waiting for submission"]')
  const rows = list.locator('li')
  await rows.first().waitFor({ timeout: 20000 })
  const total = Math.min(await rows.count(), Number(process.env.RECOVER ?? 99))
  check('pending list shows verified scores that were never submitted', total >= expectRecover, `${total} listed`)
  await page.screenshot({ path: `${SH}pw-pending.png` })
  let sent = 0
  let recognised = 0
  for (let n = 0; n < total; n++) {
    const row = rows.nth(n)
    const label = (await row.innerText()).replace(/\s+/g, ' ').slice(0, 24)
    const before = await rpc.getTransactionCount({ address: account.address })
    await row.getByRole('button', { name: /Submit onchain|Try again/ }).click()
    await Promise.race([row.getByText(/Recorded on Arc/).waitFor({ timeout: 90_000 }), row.locator('[class*=danger]').first().waitFor({ timeout: 90_000 })])
    const error = await row.locator('[class*=danger]').first().innerText().catch(() => '')
    const after = await rpc.getTransactionCount({ address: account.address })
    const href = await row.locator('a[href*="/tx/0x"]').first().getAttribute('href').catch(() => null)
    const h = href?.match(/0x[0-9a-f]{64}/i)?.[0]
    const rc = h ? await rpc.getTransactionReceipt({ hash: h as Hex }).catch(() => null) : null
    if (after > before) sent++
    else recognised++
    check(`pending score ${label}: ${after > before ? 'submitted from the list' : 'already on-chain, recognised without a second transaction'}`, !error && rc?.status === 'success', `${h ? h.slice(0, 12) + '...' : 'no link'}${error ? ' ERROR ' + error : ''}`)
    if (n < total - 1) { await page.screenshot({ path: `${SH}pw-pending-${n}.png` }); await reconnect().catch(() => undefined) }
  }
  console.log(`pending recovery: ${sent} submitted, ${recognised} recognised as already recorded`)
}

console.log('console/page errors:', problems.length ? problems.slice(0, 6) : 'none')
console.log('RESULTS', JSON.stringify(results))
await browser.close()
console.log(fails === 0 ? 'ALL PASSED' : `${fails} FAILED`)
