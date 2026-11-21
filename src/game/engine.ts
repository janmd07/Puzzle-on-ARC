/**
 * Puzzle on ARC game engine. Pure and deterministic: no DOM, no clocks, no
 * Math.random. The browser plays with it and the server replays with it.
 */
import { randInt } from './rng.js'

export const COLS = 6
export const ROWS = 6
export const CELLS = COLS * ROWS
export const KINDS = 6

export const SPECIAL = { NONE: 0, ROW: 1, COL: 2, BOMB: 3, BLAST: 4 } as const
export type Special = (typeof SPECIAL)[keyof typeof SPECIAL]

export const SCORING = {
  match3: 30,
  match4: 60,
  match5: 100,
  activation: 75,
  perSpecialTile: 10,
  comboLine: 150,
  comboBlast: 200,
  comboBomb: 250,
  comboDoubleBomb: 400,
  multStep10: 5,
  maxMult10: 50,
} as const

const MAX_CASCADE_LEVELS = 40

export interface Tile {
  id: number
  kind: number
  special: Special
}

export interface GameStats {
  matches: number
  specialsUsed: number
  combos: number
  bestChain: number
  biggestMatch: number
  /** Bit k is set once a tile of kind k has been cleared this game. */
  kindsMask: number
}

export interface GameState extends GameStats {
  board: Tile[]
  rng: number
  nextId: number
  score: number
  movesUsed: number
}

export interface Step {
  level: number
  /** Cells removed this step (spawned special cells are not listed). */
  cleared: number[]
  /** Cells that formed a match. */
  matched: number[]
  /** Cells holding a special that fired. */
  activated: number[]
  spawns: { index: number; special: Special }[]
  points: number
  mult10: number
  label: string
  /** Board after gravity and refill. */
  after: Tile[]
}

export interface MoveResult {
  valid: boolean
  reason?: string
  state: GameState
  /** Board right after the swap, before anything clears. */
  swapped: Tile[] | null
  steps: Step[]
  gained: number
  /** Set when the board was reshuffled because no move was left. */
  shuffled: Tile[] | null
}

interface Run {
  cells: number[]
  horizontal: boolean
  kind: number
}
interface Group {
  cells: Set<number>
  kind: number
  runs: Run[]
}
interface Work {
  board: Tile[]
  rng: number
  nextId: number
  score: number
  stats: GameStats
}
interface Seed {
  clear: Set<number>
  processed: Set<number>
  bonus: number
  label: string
}

export const rowOf = (i: number) => Math.floor(i / COLS)
export const colOf = (i: number) => i % COLS
export const cellAt = (r: number, c: number) => r * COLS + c

export function areAdjacent(a: number, b: number): boolean {
  if (a === b) return false
  const dr = Math.abs(rowOf(a) - rowOf(b))
  const dc = Math.abs(colOf(a) - colOf(b))
  return dr + dc === 1
}

export function matchPoints(size: number): number {
  if (size >= 5) return SCORING.match5
  if (size === 4) return SCORING.match4
  return SCORING.match3
}

export function multiplier10(level: number): number {
  return Math.min(10 + SCORING.multStep10 * level, SCORING.maxMult10)
}

/* ---------------------------------------------------------------- matching */

export function findRuns(board: Tile[]): Run[] {
  const runs: Run[] = []
  for (let r = 0; r < ROWS; r++) {
    let c = 0
    while (c < COLS) {
      const kind = board[cellAt(r, c)].kind
      let e = c + 1
      while (e < COLS && board[cellAt(r, e)].kind === kind) e++
      if (e - c >= 3) {
        const cells: number[] = []
        for (let x = c; x < e; x++) cells.push(cellAt(r, x))
        runs.push({ cells, horizontal: true, kind })
      }
      c = e
    }
  }
  for (let c = 0; c < COLS; c++) {
    let r = 0
    while (r < ROWS) {
      const kind = board[cellAt(r, c)].kind
      let e = r + 1
      while (e < ROWS && board[cellAt(e, c)].kind === kind) e++
      if (e - r >= 3) {
        const cells: number[] = []
        for (let y = r; y < e; y++) cells.push(cellAt(y, c))
        runs.push({ cells, horizontal: false, kind })
      }
      r = e
    }
  }
  return runs
}

/** Merge overlapping runs of the same kind, so L and T shapes become one group. */
function findGroups(board: Tile[]): Group[] {
  const groups: Group[] = []
  for (const run of findRuns(board)) {
    const touching = groups.filter((g) => g.kind === run.kind && run.cells.some((c) => g.cells.has(c)))
    const merged: Group = { cells: new Set(run.cells), kind: run.kind, runs: [run] }
    for (const g of touching) {
      g.cells.forEach((c) => merged.cells.add(c))
      merged.runs.push(...g.runs)
      groups.splice(groups.indexOf(g), 1)
    }
    groups.push(merged)
  }
  return groups
}

function spawnFor(group: Group, pivots: number[]): { index: number; special: Special } | null {
  const longest = group.runs.reduce((best, r) => (r.cells.length > best.cells.length ? r : best), group.runs[0])
  const hasH = group.runs.some((r) => r.horizontal)
  const hasV = group.runs.some((r) => !r.horizontal)
  let special: Special = SPECIAL.NONE
  if (longest.cells.length >= 5) special = SPECIAL.BOMB
  else if (hasH && hasV) special = SPECIAL.BLAST
  else if (longest.cells.length === 4) special = longest.horizontal ? SPECIAL.COL : SPECIAL.ROW
  if (special === SPECIAL.NONE) return null

  const pivot = pivots.find((p) => group.cells.has(p))
  if (pivot !== undefined) return { index: pivot, special }
  if (special === SPECIAL.BLAST) {
    for (const h of group.runs.filter((r) => r.horizontal)) {
      for (const v of group.runs.filter((r) => !r.horizontal)) {
        const shared = h.cells.find((c) => v.cells.includes(c))
        if (shared !== undefined) return { index: shared, special }
      }
    }
  }
  return { index: longest.cells[Math.floor((longest.cells.length - 1) / 2)], special }
}

/* ----------------------------------------------------------------- effects */

function rowCells(i: number): number[] {
  const r = rowOf(i)
  return Array.from({ length: COLS }, (_, c) => cellAt(r, c))
}
function colCells(i: number): number[] {
  const c = colOf(i)
  return Array.from({ length: ROWS }, (_, r) => cellAt(r, c))
}
function areaCells(i: number, radius: number): number[] {
  const out: number[] = []
  for (let r = rowOf(i) - radius; r <= rowOf(i) + radius; r++) {
    for (let c = colOf(i) - radius; c <= colOf(i) + radius; c++) {
      if (r >= 0 && r < ROWS && c >= 0 && c < COLS) out.push(cellAt(r, c))
    }
  }
  return out
}
function kindCells(board: Tile[], kind: number): number[] {
  const out: number[] = []
  board.forEach((t, i) => {
    if (t.kind === kind) out.push(i)
  })
  return out
}

function effectCells(board: Tile[], special: Special, i: number, targetKind: number): number[] {
  switch (special) {
    case SPECIAL.ROW:
      return rowCells(i)
    case SPECIAL.COL:
      return colCells(i)
    case SPECIAL.BLAST:
      return areaCells(i, 1)
    case SPECIAL.BOMB:
      return kindCells(board, targetKind)
    default:
      return []
  }
}

/** Activation by swapping a special tile with a neighbour (before any match check). */
function buildSeed(board: Tile[], a: number, b: number): Seed | null {
  const x = board[a]
  const y = board[b]
  if (x.special === SPECIAL.NONE && y.special === SPECIAL.NONE) return null
  const clear = new Set<number>()
  const processed = new Set<number>()

  if (x.special !== SPECIAL.NONE && y.special !== SPECIAL.NONE) {
    clear.add(a)
    clear.add(b)
    processed.add(a)
    processed.add(b)
    const both = [x.special, y.special]
    let bonus: number = SCORING.comboLine
    let label = 'Line combo'
    if (both[0] === SPECIAL.BOMB && both[1] === SPECIAL.BOMB) {
      for (let i = 0; i < CELLS; i++) clear.add(i)
      bonus = SCORING.comboDoubleBomb
      label = 'Double bomb'
    } else if (both.includes(SPECIAL.BOMB)) {
      const other = x.special === SPECIAL.BOMB ? y : x
      for (const i of kindCells(board, other.kind)) {
        effectCells(board, other.special, i, other.kind).forEach((c) => clear.add(c))
      }
      bonus = SCORING.comboBomb
      label = 'Bomb combo'
    } else if (both[0] === SPECIAL.BLAST && both[1] === SPECIAL.BLAST) {
      areaCells(b, 2).forEach((c) => clear.add(c))
      bonus = SCORING.comboBlast
      label = 'Mega blast'
    } else if (both.includes(SPECIAL.BLAST)) {
      for (let k = -1; k <= 1; k++) {
        const r = rowOf(b) + k
        const c = colOf(b) + k
        if (r >= 0 && r < ROWS) rowCells(cellAt(r, 0)).forEach((i) => clear.add(i))
        if (c >= 0 && c < COLS) colCells(cellAt(0, c)).forEach((i) => clear.add(i))
      }
      bonus = SCORING.comboBlast
      label = 'Blast cross'
    } else {
      for (const p of [a, b]) {
        rowCells(p).forEach((c) => clear.add(c))
        colCells(p).forEach((c) => clear.add(c))
      }
    }
    return { clear, processed, bonus, label }
  }

  const activeAt = x.special !== SPECIAL.NONE ? a : b
  const active = board[activeAt]
  const partner = board[activeAt === a ? b : a]
  processed.add(activeAt)
  clear.add(activeAt)
  const target = active.special === SPECIAL.BOMB ? partner.kind : active.kind
  effectCells(board, active.special, activeAt, target).forEach((c) => clear.add(c))
  return { clear, processed, bonus: SCORING.activation, label: 'Special!' }
}

/* ------------------------------------------------------------ board makers */

function newTile(work: Work, kind: number): Tile {
  return { id: work.nextId++, kind, special: SPECIAL.NONE }
}

function randomKind(work: Work, allowed: number[]): number {
  const r = randInt(work.rng, allowed.length)
  work.rng = r.state
  return allowed[r.value]
}

function generateBoard(work: Work): Tile[] {
  for (let attempt = 0; attempt < 200; attempt++) {
    const board: Tile[] = []
    for (let i = 0; i < CELLS; i++) {
      const forbidden = new Set<number>()
      if (colOf(i) >= 2 && board[i - 1].kind === board[i - 2].kind) forbidden.add(board[i - 1].kind)
      if (rowOf(i) >= 2 && board[i - COLS].kind === board[i - 2 * COLS].kind) forbidden.add(board[i - COLS].kind)
      const allowed = Array.from({ length: KINDS }, (_, k) => k).filter((k) => !forbidden.has(k))
      board.push(newTile(work, randomKind(work, allowed)))
    }
    if (hasValidMove(board)) return board
  }
  throw new Error('could not generate a playable board')
}

export function hasValidMove(board: Tile[]): boolean {
  for (let i = 0; i < CELLS; i++) {
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS) continue
      if (j === i + 1 && colOf(i) === COLS - 1) continue
      if (board[i].special !== SPECIAL.NONE || board[j].special !== SPECIAL.NONE) return true
      const copy = board.slice()
      copy[i] = board[j]
      copy[j] = board[i]
      if (findRuns(copy).length > 0) return true
    }
  }
  return false
}

function reshuffle(work: Work): Tile[] {
  for (let attempt = 0; attempt < 100; attempt++) {
    const tiles = work.board.slice()
    for (let i = tiles.length - 1; i > 0; i--) {
      const r = randInt(work.rng, i + 1)
      work.rng = r.state
      const tmp = tiles[i]
      tiles[i] = tiles[r.value]
      tiles[r.value] = tmp
    }
    if (findRuns(tiles).length === 0 && hasValidMove(tiles)) return tiles
  }
  return generateBoard(work)
}

export function createGame(seed: number): GameState {
  const work: Work = {
    board: [],
    rng: seed >>> 0,
    nextId: 1,
    score: 0,
    stats: { matches: 0, specialsUsed: 0, combos: 0, bestChain: 0, biggestMatch: 0, kindsMask: 0 },
  }
  work.board = generateBoard(work)
  return toState(work, 0)
}

function toState(work: Work, movesUsed: number): GameState {
  return {
    board: work.board,
    rng: work.rng,
    nextId: work.nextId,
    score: work.score,
    movesUsed,
    ...work.stats,
  }
}

/* -------------------------------------------------------------- resolution */

function applyGravity(work: Work, board: (Tile | null)[]): Tile[] {
  const out: Tile[] = new Array<Tile>(CELLS)
  for (let c = 0; c < COLS; c++) {
    const column: Tile[] = []
    for (let r = ROWS - 1; r >= 0; r--) {
      const t = board[cellAt(r, c)]
      if (t) column.push(t)
    }
    for (let r = ROWS - 1; r >= 0; r--) {
      const k = ROWS - 1 - r
      if (k < column.length) {
        out[cellAt(r, c)] = column[k]
      } else {
        const kind = randomKind(work, [0, 1, 2, 3, 4, 5])
        out[cellAt(r, c)] = newTile(work, kind)
      }
    }
  }
  return out
}

function resolve(work: Work, seed: Seed | null, pivots: number[]): Step[] {
  const steps: Step[] = []
  for (let level = 0; level < MAX_CASCADE_LEVELS; level++) {
    const first = level === 0 ? seed : null
    const groups = findGroups(work.board)
    const clear = new Set<number>(first ? first.clear : [])
    const processed = new Set<number>(first ? first.processed : [])
    const matched = new Set<number>()
    const spawns = new Map<number, Special>()
    let base = first ? first.bonus : 0
    if (first) {
      work.stats.specialsUsed += processed.size
      if (processed.size === 2) work.stats.combos++
    }

    for (const g of groups) {
      g.cells.forEach((c) => {
        clear.add(c)
        matched.add(c)
      })
      base += matchPoints(g.cells.size)
      work.stats.matches++
      work.stats.biggestMatch = Math.max(work.stats.biggestMatch, g.cells.size)
      const spawn = spawnFor(g, level === 0 ? pivots : [])
      if (spawn) spawns.set(spawn.index, spawn.special)
    }
    if (clear.size === 0) break

    const queue = Array.from(clear)
    while (queue.length > 0) {
      const i = queue.pop() as number
      const tile = work.board[i]
      if (processed.has(i) || tile.special === SPECIAL.NONE) continue
      processed.add(i)
      base += SCORING.activation
      work.stats.specialsUsed++
      for (const c of effectCells(work.board, tile.special, i, tile.kind)) {
        if (!clear.has(c)) {
          clear.add(c)
          queue.push(c)
        }
      }
    }

    let bySpecial = 0
    clear.forEach((c) => {
      if (!matched.has(c) && !spawns.has(c)) bySpecial++
    })
    base += SCORING.perSpecialTile * bySpecial

    const mult10 = multiplier10(level)
    const points = Math.floor((base * mult10) / 10)
    work.score += points
    work.stats.bestChain = Math.max(work.stats.bestChain, level + 1)

    const next: (Tile | null)[] = work.board.slice()
    const cleared: number[] = []
    clear.forEach((c) => {
      work.stats.kindsMask |= 1 << work.board[c].kind
      if (spawns.has(c)) return
      next[c] = null
      cleared.push(c)
    })
    spawns.forEach((special, index) => {
      next[index] = { ...work.board[index], special }
    })
    work.board = applyGravity(work, next)

    cleared.sort((x, y) => x - y)
    steps.push({
      level,
      cleared,
      matched: Array.from(matched).sort((x, y) => x - y),
      activated: Array.from(processed).sort((x, y) => x - y),
      spawns: Array.from(spawns, ([index, special]) => ({ index, special })),
      points,
      mult10,
      label: level > 0 ? `Chain x${level + 1}` : first ? first.label : 'Match',
      after: work.board.slice(),
    })
  }
  return steps
}

export function applyMove(state: GameState, a: number, b: number): MoveResult {
  const invalid = (reason: string): MoveResult => ({
    valid: false,
    reason,
    state,
    swapped: null,
    steps: [],
    gained: 0,
    shuffled: null,
  })
  const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n < CELLS
  if (!inRange(a) || !inRange(b)) return invalid('out-of-range')
  if (!areAdjacent(a, b)) return invalid('not-adjacent')

  const work: Work = {
    board: state.board.slice(),
    rng: state.rng,
    nextId: state.nextId,
    score: state.score,
    stats: {
      matches: state.matches,
      specialsUsed: state.specialsUsed,
      combos: state.combos,
      bestChain: state.bestChain,
      biggestMatch: state.biggestMatch,
      kindsMask: state.kindsMask,
    },
  }
  const tmp = work.board[a]
  work.board[a] = work.board[b]
  work.board[b] = tmp
  const swapped = work.board.slice()

  const seed = buildSeed(work.board, a, b)
  if (!seed && findRuns(work.board).length === 0) return invalid('no-match')

  const steps = resolve(work, seed, [a, b])
  let shuffled: Tile[] | null = null
  if (!hasValidMove(work.board)) {
    work.board = reshuffle(work)
    shuffled = work.board.slice()
  }
  const next = toState(work, state.movesUsed + 1)
  return { valid: true, state: next, swapped, steps, gained: next.score - state.score, shuffled }
}

/** Number of distinct token kinds cleared (0 to 6). */
export function countKinds(mask: number): number {
  let n = 0
  for (let k = 0; k < KINDS; k++) if (mask & (1 << k)) n++
  return n
}
