/** Types shared by the score server API and the browser. Type-only: no runtime code. */

export type Scope = 'global' | 'daily' | 'weekly' | 'monthly'
export type ModeFilter = 'all' | 0 | 1 | 2

/** One ScoreSubmitted event read from the Arc contract. */
export interface IndexedScore {
  player: string
  sessionId: string
  score: number
  mode: number
  /** Block timestamp, unix seconds. */
  timestamp: number
  blockNumber: number
  txHash: string
  logIndex: number
}

export interface LeaderboardRow {
  rank: number
  player: string
  score: number
  mode: number
  timestamp: number
  txHash: string
}

export interface LeaderboardPage {
  scope: Scope
  mode: ModeFilter
  page: number
  pageSize: number
  total: number
  rows: LeaderboardRow[]
  /** The searched or requesting wallet's own row in this scope, when it has one. */
  me: LeaderboardRow | null
}

export interface IndexerStatus {
  ready: boolean
  startBlock: number
  indexedBlock: number
  headBlock: number
  blocksRemaining: number
  events: number
  lastError: string | null
}

export type AchievementId = 'first-match' | 'combo-master' | 'token-master' | 'arc-champion' | 'daily-challenger' | 'onchain-pioneer'

export interface AchievementProgress {
  id: AchievementId
  unlocked: boolean
  progress: number
  target: number
  detail: string
}

export interface PlayerProfile {
  address: string
  verifiedGames: number
  acceptedSubmissions: number
  highestScore: number
  favoriteMode: number | null
  globalRank: number | null
  achievements: AchievementProgress[]
  recent: LeaderboardRow[]
}
