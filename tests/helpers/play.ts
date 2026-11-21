import { CELLS, COLS, applyMove, createGame } from '../../src/game/engine'
import type { MoveRecord } from '../../src/game/replay'

/** Play `count` greedy valid moves from `seed`. Move times are 600 ms apart. */
export function playGreedy(seed: number, count: number, gapMs = 600): { moves: MoveRecord[]; score: number } {
  let g = createGame(seed)
  const moves: MoveRecord[] = []
  for (let n = 0; n < count; n++) {
    let best: { a: number; b: number; gain: number } | null = null
    for (let i = 0; i < CELLS; i++) {
      for (const j of [i + 1, i + COLS]) {
        if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
        const r = applyMove(g, i, j)
        if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
      }
    }
    if (!best) throw new Error('no move available')
    g = applyMove(g, best.a, best.b).state
    moves.push({ a: best.a, b: best.b, t: gapMs * (n + 1) })
  }
  return { moves, score: g.score }
}
