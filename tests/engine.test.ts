import { describe, expect, test } from 'bun:test'
import {
  CELLS,
  COLS,
  SPECIAL,
  applyMove,
  createGame,
  findRuns,
  hasValidMove,
  areAdjacent,
  countKinds,
  type GameState,
  type Tile,
} from '../src/game/engine'
import { parseMoves, replay, type MoveRecord } from '../src/game/replay'

const t = (id: number, kind: number, special: 0 | 1 | 2 | 3 | 4 = 0): Tile => ({ id, kind, special })

/** A checkerboard-like pattern with no matches and no free moves except those we add. */
function pattern(): Tile[] {
  // kinds laid out so no three in a row exist in any direction
  const rows = [
    [0, 1, 2, 3, 4, 5],
    [2, 3, 4, 5, 0, 1],
    [4, 5, 0, 1, 2, 3],
    [1, 2, 3, 4, 5, 0],
    [3, 4, 5, 0, 1, 2],
    [5, 0, 1, 2, 3, 4],
  ]
  return rows.flat().map((k, i) => t(i + 1, k))
}

function stateWith(board: Tile[]): GameState {
  const g = createGame(1)
  return { ...g, board, nextId: 1000 }
}

describe('board generation', () => {
  test('is deterministic for a seed', () => {
    const a = createGame(12345)
    const b = createGame(12345)
    expect(a.board.map((x) => x.kind)).toEqual(b.board.map((x) => x.kind))
    expect(createGame(54321).board.map((x) => x.kind)).not.toEqual(a.board.map((x) => x.kind))
  })

  test('never starts with a match and always has a move', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const g = createGame(seed)
      expect(g.board.length).toBe(CELLS)
      expect(findRuns(g.board).length).toBe(0)
      expect(hasValidMove(g.board)).toBe(true)
    }
  })
})

describe('moves', () => {
  test('rejects non-adjacent and out-of-range swaps', () => {
    const g = createGame(7)
    expect(applyMove(g, 0, 2).valid).toBe(false)
    expect(applyMove(g, 5, 6).valid).toBe(false) // wraps across a row edge
    expect(applyMove(g, -1, 0).valid).toBe(false)
    expect(applyMove(g, 0, 99).valid).toBe(false)
    expect(areAdjacent(5, 6)).toBe(false)
    expect(areAdjacent(0, 6)).toBe(true)
  })

  test('invalid swaps change nothing and award nothing', () => {
    const board = pattern()
    const g = stateWith(board)
    const r = applyMove(g, 0, 1)
    expect(r.valid).toBe(false)
    expect(r.state).toBe(g)
    expect(r.gained).toBe(0)
  })

  test('a horizontal match of three scores 30 and clears three tiles', () => {
    const board = pattern()
    // Row 0: 0 1 2 3 4 5 -> make cells 1,2 kind 0 and put a kind 0 under cell 3
    board[0] = t(99, 4)
    board[1] = t(101, 0)
    board[2] = t(102, 0)
    board[COLS + 3] = t(103, 0)
    const g = stateWith(board)
    const r = applyMove(g, 3, COLS + 3)
    expect(r.valid).toBe(true)
    expect(r.steps[0].matched).toEqual([1, 2, 3])
    expect(r.steps[0].cleared).toEqual([1, 2, 3])
    expect(r.steps[0].points).toBe(30)
    expect(r.gained).toBeGreaterThanOrEqual(30)
    expect(r.state.movesUsed).toBe(1)
  })

  test('a four-tile match spawns a line special', () => {
    const board = pattern()
    for (const c of [0, 1, 3]) board[c] = t(200 + c, 0)
    board[2] = t(300, 3)
    board[COLS + 2] = t(301, 0)
    const g = stateWith(board)
    const r = applyMove(g, 2, COLS + 2)
    expect(r.valid).toBe(true)
    expect(r.steps[0].spawns.length).toBe(1)
    expect(r.steps[0].spawns[0].special).toBe(SPECIAL.COL)
    expect(r.steps[0].spawns[0].index).toBe(COLS + 2 - COLS) // pivot cell is the swapped-in tile position
  })

  test('a five-tile match spawns a bomb', () => {
    const board = pattern()
    for (const c of [0, 1, 3, 4]) board[c] = t(400 + c, 0)
    board[2] = t(500, 3)
    board[COLS + 2] = t(501, 0)
    const g = stateWith(board)
    const r = applyMove(g, 2, COLS + 2)
    expect(r.valid).toBe(true)
    expect(r.steps[0].spawns[0].special).toBe(SPECIAL.BOMB)
    expect(r.steps[0].points).toBeGreaterThanOrEqual(100)
  })

  test('swapping a row special activates it and clears the row', () => {
    const board = pattern()
    board[COLS * 2 + 2] = t(600, 0, SPECIAL.ROW)
    const g = stateWith(board)
    const r = applyMove(g, COLS * 2 + 2, COLS * 2 + 3)
    expect(r.valid).toBe(true)
    const cleared = new Set(r.steps[0].cleared)
    for (let c = 0; c < COLS; c++) expect(cleared.has(COLS * 2 + c)).toBe(true)
    expect(r.state.specialsUsed).toBeGreaterThanOrEqual(1)
    expect(r.gained).toBeGreaterThanOrEqual(75)
  })

  test('two bombs clear the whole board and pay the combo bonus', () => {
    const board = pattern()
    board[0] = t(700, 0, SPECIAL.BOMB)
    board[1] = t(701, 1, SPECIAL.BOMB)
    const g = stateWith(board)
    const r = applyMove(g, 0, 1)
    expect(r.valid).toBe(true)
    expect(r.steps[0].cleared.length).toBe(CELLS)
    expect(r.state.combos).toBe(1)
    expect(r.gained).toBeGreaterThanOrEqual(400)
  })

  test('chain multiplier grows with cascade level', () => {
    // Find a seed whose first valid move cascades at least once.
    let found = false
    for (let seed = 1; seed < 400 && !found; seed++) {
      let g = createGame(seed)
      for (let i = 0; i < CELLS && !found; i++) {
        for (const j of [i + 1, i + COLS]) {
          if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
          const r = applyMove(g, i, j)
          if (r.valid && r.steps.length >= 2) {
            expect(r.steps[1].mult10).toBeGreaterThan(r.steps[0].mult10)
            found = true
            break
          }
        }
      }
      g = createGame(seed)
    }
    expect(found).toBe(true)
  })

  test('boards are never left deadlocked', () => {
    let g = createGame(99)
    for (let n = 0; n < 40; n++) {
      let moved = false
      for (let i = 0; i < CELLS && !moved; i++) {
        for (const j of [i + 1, i + COLS]) {
          if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
          const r = applyMove(g, i, j)
          if (r.valid) {
            g = r.state
            moved = true
            expect(hasValidMove(g.board)).toBe(true)
            expect(g.board.length).toBe(CELLS)
            break
          }
        }
      }
      expect(moved).toBe(true)
    }
  })
})

/** Play a full greedy game and record the moves. */
function play(seed: number, count: number): { moves: MoveRecord[]; score: number } {
  let g = createGame(seed)
  const moves: MoveRecord[] = []
  for (let n = 0; n < count; n++) {
    let best: { a: number; b: number; score: number } | null = null
    for (let i = 0; i < CELLS; i++) {
      for (const j of [i + 1, i + COLS]) {
        if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
        const r = applyMove(g, i, j)
        if (r.valid && (!best || r.gained > best.score)) best = { a: i, b: j, score: r.gained }
      }
    }
    if (!best) throw new Error('no move')
    g = applyMove(g, best.a, best.b).state
    moves.push({ a: best.a, b: best.b, t: 1000 + n * 1000 })
  }
  return { moves, score: g.score }
}

describe('replay', () => {
  test('recomputes the same score from the seed', () => {
    const { moves, score } = play(2024, 60)
    const r = replay(0, 2024, moves)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.score).toBe(score)
  })

  test('a different seed does not reproduce the claimed moves', () => {
    const { moves, score } = play(2024, 60)
    const r = replay(0, 2025, moves)
    expect(!r.ok || r.score !== score).toBe(true)
  })

  test('rejects illegal moves, wrong move counts and bot-speed play', () => {
    const { moves } = play(31, 60)
    expect(replay(0, 31, moves.slice(0, 59)).ok).toBe(false)
    const fast = moves.map((m, i) => ({ ...m, t: i * 100 }))
    expect(replay(0, 31, fast).ok).toBe(false)
    const bad = moves.slice()
    bad[3] = { a: 0, b: 2, t: bad[3].t }
    expect(replay(0, 31, bad).ok).toBe(false)
  })

  test('time attack rejects moves after the clock', () => {
    const { moves } = play(8, 5)
    const late = moves.map((m, i) => ({ ...m, t: 100_000 + i * 1000 }))
    expect(replay(1, 8, late).ok).toBe(false)
    expect(replay(1, 8, moves).ok).toBe(true)
  })

  test('parseMoves validates shape', () => {
    expect(parseMoves([{ a: 1, b: 2, t: 600 }])).not.toBeNull()
    expect(parseMoves([{ a: 1.5, b: 2, t: 600 }])).toBeNull()
    expect(parseMoves('x')).toBeNull()
    expect(parseMoves([{ a: 1, b: 2 }])).toBeNull()
  })
})

describe('stats and session completion', () => {
  test('kindsMask records every token kind that was cleared', () => {
    const board = pattern()
    board[0] = t(99, 4)
    board[1] = t(101, 0)
    board[2] = t(102, 0)
    board[COLS + 3] = t(103, 0)
    const r = applyMove(stateWith(board), 3, COLS + 3)
    expect(r.valid).toBe(true)
    expect(r.state.kindsMask & 1).toBe(1) // kind 0 was cleared
    expect(countKinds(r.state.kindsMask)).toBeGreaterThanOrEqual(1)
  })

  test('a color bomb swap clears every tile of the partner kind', () => {
    const board = pattern()
    board[0] = t(800, 0, SPECIAL.BOMB)
    const partnerKind = board[1].kind
    const g = stateWith(board)
    const r = applyMove(g, 0, 1)
    expect(r.valid).toBe(true)
    const expected = board.map((x, i) => (x.kind === partnerKind || i === 0 ? i : -1)).filter((i) => i >= 0)
    for (const i of expected) expect(r.steps[0].cleared.includes(i) || r.steps[0].spawns.some((s) => s.index === i)).toBe(true)
  })

  test('a Classic game ends exactly at 60 moves and counts them', () => {
    const { moves } = play(77, 60)
    const r = replay(0, 77, moves)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.movesUsed).toBe(60)
    expect(replay(0, 77, [...moves, { a: 0, b: 1, t: 999_999 }]).ok).toBe(false)
  })

  test('daily boards are identical for the same seed and differ across seeds', () => {
    expect(createGame(4242).board.map((x) => x.kind)).toEqual(createGame(4242).board.map((x) => x.kind))
    expect(createGame(4242).board.map((x) => x.kind)).not.toEqual(createGame(4243).board.map((x) => x.kind))
  })

  test('refills keep the board full after every move', () => {
    let g = createGame(5)
    for (let n = 0; n < 25; n++) {
      outer: for (let i = 0; i < CELLS; i++) {
        for (const j of [i + 1, i + COLS]) {
          if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
          const r = applyMove(g, i, j)
          if (r.valid) {
            g = r.state
            expect(g.board.every((x) => x && x.kind >= 0 && x.kind < 6)).toBe(true)
            expect(new Set(g.board.map((x) => x.id)).size).toBe(CELLS)
            break outer
          }
        }
      }
    }
  })
})
