import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import { KIND_META, TileFace } from '../src/components/TileArt'
import { CELLS, COLS, KINDS, applyMove, createGame, type GameState } from '../src/game/engine'

const EXPECTED = ['USDC', 'EURC', 'cirBTC', 'ETH', 'Circle', 'Arc']

describe('six game assets', () => {
  test('exactly six tile kinds, in the agreed order', () => {
    expect(KINDS).toBe(6)
    expect(KIND_META.map((m) => m.name)).toEqual(EXPECTED)
  })

  test('every kind renders its own labelled tile', () => {
    EXPECTED.forEach((name, k) => {
      const html = renderToString(<TileFace kind={k} special={0} />)
      expect(html).toContain(`aria-label="${name}"`)
      expect(html).toContain(k === 2 || k === 4 ? '<img' : '<svg')
    })
  })

  test('cirBTC and Circle tiles point at the official files in public/logos', () => {
    expect(renderToString(<TileFace kind={2} special={0} />)).toContain('src="/logos/cirbtc.png"')
    expect(renderToString(<TileFace kind={4} special={0} />)).toContain('src="/logos/circle.png"')
  })

  test('all six kinds appear on boards and can each be matched and cleared in play', () => {
    const seen = new Set<number>()
    let cleared = 0
    for (let seed = 1; seed <= 30; seed++) {
      let g: GameState = createGame(seed)
      g.board.forEach((t) => seen.add(t.kind))
      for (let n = 0; n < 30; n++) {
        let moved = false
        for (let i = 0; i < CELLS && !moved; i++) {
          for (const j of [i + 1, i + COLS]) {
            if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
            const r = applyMove(g, i, j)
            if (r.valid) {
              g = r.state
              moved = true
              break
            }
          }
        }
      }
      cleared |= g.kindsMask
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5])
    expect(cleared).toBe(0b111111)
  })
})

describe('cinematic home layer', () => {
  test('floating tokens are decorative, input-proof and cover all six tokens', async () => {
    const { FloatingTokens } = await import('../src/components/FloatingTokens')
    const { SettingsProvider } = await import('../src/lib/settings')
    const html = renderToString(
      <SettingsProvider>
        <FloatingTokens />
      </SettingsProvider>,
    )
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('pointer-events-none')
    expect((html.match(/class="floater /g) ?? []).length).toBe(14)
    // One distinct keyframe path per floater, so no two drift alike.
    expect(new Set(html.match(/@keyframes tk\d+/g)).size).toBe(14)
    // The layer is not clickable and is never given interactive elements.
    expect(html).not.toContain('<button')
    expect(html).not.toContain('<a ')
  })
})
