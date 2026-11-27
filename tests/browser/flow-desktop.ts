import { launch, newPage, BASE, overflow } from './common'
import { CELLS, COLS, applyMove, createGame, type GameState } from '../../src/game/engine'

type W = { __mock: { log: string[]; chainId: string; emit: (e: string, v: string) => void } }
const NAMES = ['USDC', 'EURC', 'cirBTC', 'ETH', 'Circle', 'Arc']
const SH = '/tmp/pw/shots/'
const results: [string, boolean, string][] = []
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const b = await launch()
const { ctx, page, errors } = await newPage(b, { width: 1280, height: 900 })

// Fake receipts only for hashes the mock wallet invents. Everything else goes to the real RPC.
const hits: string[] = []
const fake = { mode: 'pending' as 'pending' | 'reverted' | 'success' }
const FAKE_RE = /^0x(0[1-9a-f])\1{31}$/
await ctx.route(/rpc\.testnet\.arc\.io/, async (route) => {
  const body = route.request().postData()
  if (!body) return route.continue()
  const one = async (r: { id: number; method: string; params: unknown[] }) => {
    hits.push(r.method + ':' + String(r.params?.[0]).slice(0, 12))
    // The mock wallet address has no USDC on Arc. Report a balance so the pre-flight fee check can pass.
    if (r.method === 'eth_getBalance' && String(r.params[0]).toLowerCase() === '0x1111111111111111111111111111111111111111') return { jsonrpc: '2.0', id: r.id, result: '0x56bc75e2d63100000' }
    if (r.method === 'eth_getTransactionReceipt' && FAKE_RE.test(String(r.params[0]))) {
      if (fake.mode === 'pending') return { jsonrpc: '2.0', id: r.id, result: null }
      const h = String(r.params[0])
      return { jsonrpc: '2.0', id: r.id, result: { transactionHash: h, transactionIndex: '0x0', blockHash: '0x' + 'ab'.repeat(32), blockNumber: '0x1f4', from: '0x1111111111111111111111111111111111111111', to: '0x9a84014cf4fa85267486c714efe3e39afa142b06', cumulativeGasUsed: '0x30d40', gasUsed: '0x30d40', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [], logsBloom: '0x' + '00'.repeat(256), status: fake.mode === 'success' ? '0x1' : '0x0', type: '0x2' } }
    }
    if (r.method === 'eth_getTransactionByHash' && FAKE_RE.test(String(r.params[0]))) {
      const mined = fake.mode !== 'pending'
      return { jsonrpc: '2.0', id: r.id, result: { hash: String(r.params[0]), nonce: '0x0', blockHash: mined ? '0x' + 'ab'.repeat(32) : null, blockNumber: mined ? '0x1f4' : null, transactionIndex: mined ? '0x0' : null, from: '0x1111111111111111111111111111111111111111', to: '0x9a84014cf4fa85267486c714efe3e39afa142b06', value: '0x0', gas: '0x30d40', gasPrice: '0x3b9aca00', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x3b9aca00', input: '0x', type: '0x2', chainId: '0x4cef52', accessList: [], v: '0x0', r: '0x1', s: '0x1', yParity: '0x0' } }
    }
    const res = await fetch('https://rpc.testnet.arc.io', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r) })
    return res.json()
  }
  const parsed = JSON.parse(body)
  const out = Array.isArray(parsed) ? await Promise.all(parsed.map(one)) : await one(parsed)
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(out) })
})

let seed = 0
const apiOrigin = process.env.API_ORIGIN
const apiHits = { external: 0, sameOrigin: 0 }
page.on('request', (r) => { const u = r.url(); if (apiOrigin && u.startsWith(apiOrigin + '/')) apiHits.external++; else if (u.includes('/api/')) apiHits.sameOrigin++ })
page.on('response', async (r) => { if (/\/(api\/)?session$/.test(r.url().split('?')[0]) && r.request().method() === 'POST') { try { seed = ((await r.json()) as { seed: number }).seed } catch { /* ignore */ } } })

const text = (re: RegExp) => page.getByText(re).first()
const waitText = async (re: RegExp, ms = 15000) => { await text(re).waitFor({ timeout: ms }) }
const hud = (label: string) => page.evaluate((l) => { const el = [...document.querySelectorAll('div')].find((d) => d.textContent?.trim() === l && d.children.length <= 1 && d.nextElementSibling); return el?.nextElementSibling?.textContent ?? null }, label)
const labels = () => page.locator('[role=grid] [role=img]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))

await page.goto(BASE, { waitUntil: 'networkidle' })

// ---- wallet + network
await page.getByRole('button', { name: /Connect Wallet/i }).first().click()
await page.getByText('Browser Wallet').click()
await page.waitForTimeout(1500)
check('Wallet connects (address shown in header)', await page.getByText(/0x1111\.\.\.1111/).first().isVisible())
check('Connecting auto-requests Arc Testnet (wallet_switchEthereumChain)', await page.evaluate(() => (window as unknown as W).__mock.log.includes('wallet_switchEthereumChain')))
await page.evaluate(() => { const m = (window as unknown as W).__mock; m.chainId = '0x1'; m.emit('chainChanged', '0x1') })
await page.waitForTimeout(1200)
check('Unsupported network banner appears when the wallet moves to Ethereum', await text(/unsupported network/i).isVisible())
await page.screenshot({ path: SH + '03-wrong-network.png' })
await page.getByRole('button', { name: /Switch to Arc Testnet/i }).click()
await page.waitForTimeout(1500)
check('Switching to Arc Testnet clears the banner', !(await text(/unsupported network/i).isVisible().catch(() => false)))
check('Wallet asked to switch to chain 0x4cef52', await page.evaluate(() => (window as unknown as { __mock: { chainId: string } }).__mock.chainId === '0x4cef52'))
await page.screenshot({ path: SH + '04-connected-arc.png' })

// ---- mode picker
await page.getByRole('button', { name: 'Play', exact: true }).first().click()
await page.waitForTimeout(500)
await page.screenshot({ path: SH + '05-mode-picker.png' })
await page.getByRole('button', { name: /Start Classic/i }).click()
await page.locator('[role=grid] [role=img]').first().waitFor({ timeout: 15000 })
await page.waitForTimeout(1500)
await page.screenshot({ path: SH + '06-game-start.png' })

let g: GameState = createGame(seed)
const lab0 = await labels()
check('Board has 36 tiles', lab0.length === 36, String(lab0.length))
check('Board tiles match the seeded engine board in order', lab0.every((l, i) => l === NAMES[g.board[i].kind]))
const seenKinds = new Set(lab0)
check('Board shows at least five of the six categories at start', seenKinds.size >= 5, [...seenKinds].join(','))
check('Moves left starts at 60', (await hud('Moves left')) === '60')
const board = (await page.locator('[role=grid]').boundingBox())!
const inner = { x: board.x + 8, y: board.y + 8, w: board.width - 16, h: board.height - 16 }
const click = async (i: number) => page.mouse.click(inner.x + ((i % COLS) + 0.5) * (inner.w / 6), inner.y + (Math.floor(i / COLS) + 0.5) * (inner.h / 6))

// invalid swap: bounce back, no move spent
let bad: [number, number] | null = null
for (let i = 0; i < CELLS && !bad; i++) for (const j of [i + 1, i + COLS]) { if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue; if (!applyMove(g, i, j).valid) { bad = [i, j]; break } }
await click(bad![0]); await sleep(150); await click(bad![1]); await sleep(900)
check('Invalid swap is reversed and costs no move', (await hud('Moves left')) === '60' && JSON.stringify(await labels()) === JSON.stringify(lab0))

// ---- play all 60 moves with real clicks
let shotCombo = false
const start = Date.now()
for (let n = 0; n < 60; n++) {
  let best: { a: number; b: number; gain: number; steps: number } | null = null
  for (let i = 0; i < CELLS; i++) for (const j of [i + 1, i + COLS]) {
    if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
    const r = applyMove(g, i, j)
    if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained, steps: r.steps.length }
  }
  const mv = best!
  await click(mv.a); await sleep(120); await click(mv.b)
  if (!shotCombo && mv.steps >= 2) { shotCombo = true; await sleep(520); await page.screenshot({ path: SH + '07-combo-mid-animation.png' }) }
  g = applyMove(g, mv.a, mv.b).state
  const want = String(60 - (n + 1))
  const t0 = Date.now()
  while ((await hud('Moves left')) !== want) { if (Date.now() - t0 > 15000) { check(`Move ${n + 1} registered in the UI`, false); throw new Error('desync at move ' + (n + 1)) } await sleep(120) }
  if (n === 29) await page.screenshot({ path: SH + '08-game-mid.png' })
  if (n % 6 === 5) (await labels()).forEach((l) => seenKinds.add(l.replace(/ (Row|Column|Color|Blast).*$/, '')))
}
check('All six categories (USDC, EURC, cirBTC, ETH, Circle, Arc) rendered during play', NAMES.every((n) => seenKinds.has(n)), [...seenKinds].join(','))
check('60 moves played through real clicks', true, `${Math.round((Date.now() - start) / 1000)}s`)
check('HUD score equals the engine score', (await page.locator('body').innerText()).includes(g.score.toLocaleString()), String(g.score))

// ---- results + submission states
await page.waitForTimeout(300)
await page.screenshot({ path: SH + '09-results-validating.png' })
await waitText(/SUBMIT SCORE ONCHAIN/, 20000)
check('Results show Puzzle on ARC branding and verified score', await text(/Puzzle on ARC - Classic complete/).isVisible() && await text(/Score verified by the server/).isVisible())
check('State: Ready to submit', await text(/Ready to submit/).isVisible())
await page.screenshot({ path: SH + '10-results-ready.png', fullPage: true })

await page.evaluate(() => { (window as unknown as { __mock: { sendMode: string } }).__mock.sendMode = 'reject' })
await page.getByRole('button', { name: /SUBMIT SCORE ONCHAIN/ }).click()
await waitText(/You cancelled the request/)
check('Wallet rejection shows a calm cancelled message and stays ready', await text(/Ready to submit/).isVisible())
await page.screenshot({ path: SH + '11-results-cancelled.png', fullPage: true })

await page.evaluate(() => { const m = (window as unknown as { __mock: { sendMode: string; sendDelay: number } }).__mock; m.sendMode = 'hash'; m.sendDelay = 2500 })
fake.mode = 'reverted'
await page.getByRole('button', { name: /SUBMIT SCORE ONCHAIN/ }).click()
await page.waitForTimeout(700)
check('State: Awaiting wallet approval', await text(/Awaiting wallet approval/).isVisible())
await page.screenshot({ path: SH + '12-results-awaiting-wallet.png', fullPage: true })
try { await waitText(/Transaction failed/, 20000) } catch (e) {
  console.log('DEBUG failed-state wait timed out. rpc hits:', hits.slice(-12).join(' '))
  console.log('DEBUG mock log:', await page.evaluate(() => (window as unknown as W).__mock.log.slice(-8).join(',')))
  console.log('DEBUG results text:', (await page.locator('section[aria-label="Game results"]').innerText()).replace(/\n/g, ' | ').slice(0, 500))
  await page.screenshot({ path: SH + 'debug-failed.png', fullPage: true }); throw e }
check('Reverted receipt shows Transaction failed (never success)', !(await text(/Transaction confirmed/).isVisible().catch(() => false)))
await page.screenshot({ path: SH + '13-results-failed.png', fullPage: true })

fake.mode = 'pending'
await page.evaluate(() => { (window as unknown as { __mock: { sendDelay: number } }).__mock.sendDelay = 0 })
await page.getByRole('button', { name: /TRY AGAIN/ }).click()
await waitText(/Transaction pending/, 10000)
check('State: Transaction pending (no receipt yet)', !(await text(/Transaction confirmed/).isVisible().catch(() => false)))
await page.waitForTimeout(500)
const shareBefore = await page.locator('section[aria-label="Game results"]').innerText()
check('Share text makes no onchain claim while pending', !/Recorded onchain/.test(shareBefore))
await page.screenshot({ path: SH + '14-results-pending.png', fullPage: true })

fake.mode = 'success'
await waitText(/Transaction confirmed/, 25000)
await page.waitForTimeout(500)
const mockHash = await page.evaluate(() => (window as unknown as { __mock: { lastHash: string } }).__mock.lastHash)
const link = await page.getByRole('link', { name: /View on Arc Explorer/ }).getAttribute('href')
check('Confirmed state shows explorer link with the transaction hash', link === `https://explorer.testnet.arc.io/tx/${mockHash}`, link ?? '')
const shareAfter = await page.locator('section[aria-label="Game results"]').innerText()
check('Share text includes hash and link only after confirmation', /Recorded onchain on Arc/.test(shareAfter) && shareAfter.includes(mockHash))
await page.screenshot({ path: SH + '15-results-confirmed.png', fullPage: true })

// ---- leaderboard / profile / other pages
for (const [nav, file] of [['Leaderboard', '16-leaderboard'], ['Profile', '17-profile'], ['Daily Challenge', '18-daily'], ['How to Play', '19-how']] as const) {
  await page.getByRole('button', { name: nav, exact: true }).first().click()
  await page.waitForTimeout(1800)
  await page.screenshot({ path: SH + file + '.png', fullPage: true })
  check(`${nav} page has no horizontal overflow`, (await overflow(page)) === 0)
}
// leaderboard details
await page.getByRole('button', { name: 'Leaderboard', exact: true }).first().click()
await page.waitForTimeout(1500)
const lbText = await page.locator('main').innerText()
check('Leaderboard lists the real indexed test submission (score 9,085)', lbText.includes('9,085') && lbText.includes('0x2c0c...8206'))
const txLink = await page.locator('a[aria-label^="Transaction 0x6c60bdf7"]').first().getAttribute('href').catch(() => null)
check('Leaderboard row links to the real transaction on Arc Explorer', txLink === 'https://explorer.testnet.arc.io/tx/0x6c60bdf7cb10d1ea75499264aa6f92011d4f40922f5696cbd6e24714bd4339c1', txLink ?? 'none')
await page.getByPlaceholder(/Search wallet/).fill('0x2c0c')
await page.waitForTimeout(1200)
check('Wallet search filters the leaderboard', (await page.locator('main ol li').count()) === 1)
await page.getByPlaceholder(/Search wallet/).fill('0xdead')
await page.waitForTimeout(1200)
check('Search with no match shows empty state', await text(/No wallet matches that search/).isVisible())
await page.getByPlaceholder(/Search wallet/).fill('')
for (const tab of ['Today', 'This week', 'This month']) { await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(800) }
await page.getByRole('tab', { name: 'Time Attack' }).click(); await page.waitForTimeout(900)
check('Time Attack filter shows its scores, or the empty state when there are none', (await text(/No accepted scores in this view yet/).isVisible()) || (await page.locator('a[href*="/tx/0x"]').count()) > 0)
await page.screenshot({ path: SH + '20-leaderboard-empty-filter.png' })

// profile of the real test wallet
await page.getByRole('button', { name: 'Profile', exact: true }).first().click()
await page.getByPlaceholder(/Look up/).fill('0x2c0ceC600Baea62f5fe6A20b6bC2170ae20D8206')
await page.waitForTimeout(2000)
const prof = await page.locator('main').innerText()
check('Profile lookup shows real data (rank #1, 9,085, Onchain Pioneer unlocked)', prof.includes('#1') && prof.includes('9,085') && /Onchain Pioneer/.test(prof) && /unlocked/i.test(prof))
await page.screenshot({ path: SH + '21-profile-test-wallet.png', fullPage: true })

// ---- toggles
const snd = page.getByRole('button', { name: /Turn sound off/ }).first()
await snd.click(); await page.waitForTimeout(200)
check('Sound toggle flips to off', (await page.getByRole('button', { name: /Turn sound on/ }).count()) > 0)
const anim = page.getByRole('button', { name: /Turn animations off/ }).first()
await anim.click(); await page.waitForTimeout(200)
check('Animation toggle sets data-motion=off', (await page.evaluate(() => document.documentElement.dataset.motion)) === 'off')

if (apiOrigin) check('All API calls went to the configured score server origin', apiHits.external > 20 && apiHits.sameOrigin === 0, `${apiHits.external} external, ${apiHits.sameOrigin} same-origin`)
console.log('\nconsole/page errors:', errors.length ? errors : 'none')
console.log(`\n${results.filter((r) => r[1]).length}/${results.length} checks passed`)
await b.close()
process.exit(results.every((r) => r[1]) ? 0 : 1)
