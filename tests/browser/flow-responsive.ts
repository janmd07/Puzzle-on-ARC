import { launch, newPage, BASE, overflow } from './common'
import { CELLS, COLS, applyMove, createGame } from '../../src/game/engine'

const SH = '/tmp/pw/shots/'
const results: [string, boolean, string][] = []
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const b = await launch()

for (const [name, w, h, touch] of [['tablet', 820, 1180, true], ['mobile', 375, 760, true], ['small-desktop', 1024, 768, false]] as const) {
  const { page, errors } = await newPage(b, { width: w, height: h, touch })
  let seed = 0
  page.on('response', async (r) => { if (/\/(api\/)?session$/.test(r.url().split('?')[0]) && r.request().method() === 'POST') { try { seed = ((await r.json()) as { seed: number }).seed } catch { /* ignore */ } } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  check(`[${name}] home: no horizontal overflow`, (await overflow(page)) === 0, `scrollWidth overflow ${await overflow(page)}px`)
  await page.screenshot({ path: `${SH}r-${name}-home.png` })
  await page.getByRole('button', { name: /Connect Wallet/i }).first().click()
  await page.getByText('Browser Wallet').click()
  await page.waitForTimeout(1500)
  check(`[${name}] wallet connected, address visible`, await page.getByText(/0x1111\.\.\.1111/).first().isVisible())
  await page.screenshot({ path: `${SH}r-${name}-connected.png` })
  await page.getByRole('button', { name: 'Play', exact: true }).first().click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${SH}r-${name}-picker.png` })
  await page.getByRole('button', { name: /Start Classic/i }).click()
  await page.locator('[role=grid] [role=img]').first().waitFor({ timeout: 15000 })
  await page.waitForTimeout(1500)
  check(`[${name}] game screen: no horizontal overflow`, (await overflow(page)) === 0, `${await overflow(page)}px`)
  const box = (await page.locator('[role=grid]').boundingBox())!
  check(`[${name}] board fits the viewport and is square`, box.x >= 0 && box.x + box.width <= w + 0.5 && Math.abs(box.width - box.height) < 2, `${Math.round(box.width)}x${Math.round(box.height)} in ${w}px`)
  const hudTop = (await page.getByText('Score', { exact: true }).first().boundingBox())!
  check(`[${name}] HUD sits above the board (board first)`, hudTop.y < box.y)
  await page.screenshot({ path: `${SH}r-${name}-game.png` })
  await page.screenshot({ path: `${SH}r-${name}-game-full.png`, fullPage: true })
  const sideY = (await page.getByText('Achievements').first().boundingBox())!
  if (w < 1024) check(`[${name}] sidebar sits below the board`, sideY.y > box.y + box.height - 5)

  // swipe / drag a valid move
  const g = createGame(seed)
  let mv: [number, number] | null = null
  for (let i = 0; i < CELLS && !mv; i++) for (const j of [i + 1, i + COLS]) { if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue; if (applyMove(g, i, j).valid) { mv = [i, j]; break } }
  const inner = { x: box.x + 6, y: box.y + 6, w: box.width - 12, h: box.height - 12 }
  const center = (i: number) => ({ x: inner.x + ((i % COLS) + 0.5) * (inner.w / 6), y: inner.y + (Math.floor(i / COLS) + 0.5) * (inner.h / 6) })
  const from = center(mv![0]), to = center(mv![1])
  if (touch) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] })
    for (let k = 1; k <= 4; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * k) / 4, y: from.y + ((to.y - from.y) * k) / 4 }] }); await sleep(30) }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else {
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 5 }); await page.mouse.up()
  }
  await page.waitForTimeout(1800)
  const moves = await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.textContent?.trim() === 'Moves left' && d.nextElementSibling); return el?.nextElementSibling?.textContent ?? null })
  check(`[${name}] ${touch ? 'touch swipe' : 'mouse drag'} plays a move (moves left 59)`, moves === '59', String(moves))
  await page.screenshot({ path: `${SH}r-${name}-after-swipe.png` })

  for (const nav of ['Leaderboard', 'Daily Challenge', 'Profile', 'How to Play']) {
    await page.getByRole('button', { name: nav, exact: true }).first().click()
    await page.waitForTimeout(1500)
    check(`[${name}] ${nav}: no horizontal overflow`, (await overflow(page)) === 0, `${await overflow(page)}px`)
    if (nav === 'Leaderboard' || nav === 'Profile') await page.screenshot({ path: `${SH}r-${name}-${nav.toLowerCase()}.png`, fullPage: true })
  }
  // tap targets in header
  const small = await page.evaluate(() => [...document.querySelectorAll('header button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 40 || r.width < 40) }).length)
  check(`[${name}] header buttons are at least 40px`, small === 0, `${small} too small`)
  console.log(`[${name}] console/page errors:`, errors.length ? errors : 'none')
  await page.close()
}

// reduced motion honoured
const rm = await newPage(b, { width: 1280, height: 800, reduced: true })
await rm.page.goto(BASE, { waitUntil: 'networkidle' })
check('prefers-reduced-motion turns animations off by default', (await rm.page.evaluate(() => document.documentElement.dataset.motion)) === 'off')
console.log(`\n${results.filter((r) => r[1]).length}/${results.length} checks passed`)
await b.close()
process.exit(results.every((r) => r[1]) ? 0 : 1)
