/**
 * Replays a recorded game from its seed. The server uses this to recompute the
 * score itself and never trusts a score sent by the browser.
 */
import { applyMove, createGame, type GameState } from './engine.js'
import {
  MAX_RECORDED_MOVES,
  MIN_MOVE_INTERVAL_MS,
  MODES,
  TIME_ATTACK_GRACE_MS,
  GAME_MODE,
  type GameMode,
} from './modes.js'

export interface MoveRecord {
  a: number
  b: number
  /** Milliseconds since the session started, as measured by the player's browser. */
  t: number
}

export type ReplayResult =
  | { ok: true; score: number; movesUsed: number; state: GameState }
  | { ok: false; error: string }

export function parseMoves(input: unknown): MoveRecord[] | null {
  if (!Array.isArray(input) || input.length > MAX_RECORDED_MOVES) return null
  const out: MoveRecord[] = []
  for (const item of input as unknown[]) {
    if (typeof item !== 'object' || item === null) return null
    const { a, b, t } = item as Record<string, unknown>
    if (typeof a !== 'number' || typeof b !== 'number' || typeof t !== 'number') return null
    if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(t) || t < 0) return null
    out.push({ a, b, t })
  }
  return out
}

export function replay(mode: GameMode, seed: number, moves: MoveRecord[]): ReplayResult {
  const config = MODES[mode]
  if (moves.length === 0) return { ok: false, error: 'No moves recorded.' }
  if (config.maxMoves > 0 && moves.length !== config.maxMoves) {
    return { ok: false, error: `This mode needs exactly ${config.maxMoves} moves; got ${moves.length}.` }
  }

  let state = createGame(seed)
  let lastT = -MIN_MOVE_INTERVAL_MS
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]
    if (m.t - lastT < MIN_MOVE_INTERVAL_MS) return { ok: false, error: `Move ${i + 1} came too fast.` }
    if (mode === GAME_MODE.TIME_ATTACK && m.t > config.durationMs + TIME_ATTACK_GRACE_MS) {
      return { ok: false, error: `Move ${i + 1} came after the clock ran out.` }
    }
    lastT = m.t
    const result = applyMove(state, m.a, m.b)
    if (!result.valid) return { ok: false, error: `Move ${i + 1} is not a legal move.` }
    state = result.state
  }
  return { ok: true, score: state.score, movesUsed: state.movesUsed, state }
}
