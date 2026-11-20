export const GAME_MODE = { CLASSIC: 0, TIME_ATTACK: 1, DAILY: 2 } as const
export type GameMode = (typeof GAME_MODE)[keyof typeof GAME_MODE]

export interface ModeConfig {
  id: GameMode
  key: 'classic' | 'time-attack' | 'daily'
  name: string
  blurb: string
  /** Moves allowed. 0 means unlimited (time attack is bounded by the clock). */
  maxMoves: number
  /** Countdown in ms. 0 means no clock. */
  durationMs: number
}

export const MODES: Record<GameMode, ModeConfig> = {
  0: {
    id: 0,
    key: 'classic',
    name: 'Classic',
    blurb: '60 moves. No clock. Chase the highest score.',
    maxMoves: 60,
    durationMs: 0,
  },
  1: {
    id: 1,
    key: 'time-attack',
    name: 'Time Attack',
    blurb: '90 seconds on the clock. Score as much as you can.',
    maxMoves: 0,
    durationMs: 90_000,
  },
  2: {
    id: 2,
    key: 'daily',
    name: 'Daily Challenge',
    blurb: 'Same board for everyone. One scored run per wallet per day.',
    maxMoves: 60,
    durationMs: 0,
  },
}

export const MODE_LIST: ModeConfig[] = [MODES[0], MODES[1], MODES[2]]

/** A human needs more than this between two moves (animations alone take longer). */
export const MIN_MOVE_INTERVAL_MS = 500
/** Clock slack for network and scheduling jitter in Time Attack. */
export const TIME_ATTACK_GRACE_MS = 2_000
/** Hard cap on recorded moves, so a replay request stays bounded. */
export const MAX_RECORDED_MOVES = 400

const DAY_MS = 86_400_000

/** UTC day number since the Unix epoch. Matches the contract's block.timestamp / 1 days. */
export function dayIdFor(ms: number): number {
  return Math.floor(ms / DAY_MS)
}

export function dayEndsAt(dayId: number): number {
  return (dayId + 1) * DAY_MS
}

export function isGameMode(value: unknown): value is GameMode {
  return value === 0 || value === 1 || value === 2
}

/** The message a player signs to prove wallet ownership before a Daily Challenge. Shared by app and server. */
export const dailyMessage = (dayId: number, address: string) =>
  `Puzzle on ARC daily challenge ${dayId}\nWallet: ${address}\nThis signature only proves you own this wallet. It sends no transaction and costs no gas.`
