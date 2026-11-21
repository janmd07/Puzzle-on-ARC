/**
 * Pure leaderboard and profile logic over indexed ScoreSubmitted events.
 * Every row here comes from a contract event. Nothing is invented.
 */
import type {
  AchievementProgress,
  IndexedScore,
  LeaderboardPage,
  LeaderboardRow,
  ModeFilter,
  PlayerProfile,
  Scope,
} from '../src/lib/indexTypes'

/** Per-wallet record of games the server replayed and accepted. Persisted in the `players` table. */
export interface PlayerRecord {
  verifiedGames: number
  bestChain: number
  /** Most distinct token kinds cleared in a single game. */
  bestKindCount: number
  everMatched: boolean
  everCombo: boolean
}

export const emptyPlayer = (): PlayerRecord => ({ verifiedGames: 0, bestChain: 0, bestKindCount: 0, everMatched: false, everCombo: false })

const DAY = 86_400

/** Window in unix seconds, UTC. Weeks start on Monday. */
export function scopeRange(scope: Scope, nowMs: number): { from: number; to: number } {
  const now = Math.floor(nowMs / 1000)
  if (scope === 'global') return { from: 0, to: Number.MAX_SAFE_INTEGER }
  const dayStart = now - (now % DAY)
  if (scope === 'daily') return { from: dayStart, to: dayStart + DAY }
  if (scope === 'weekly') {
    const dow = new Date(dayStart * 1000).getUTCDay() // 0 = Sunday
    const sinceMonday = (dow + 6) % 7
    const from = dayStart - sinceMonday * DAY
    return { from, to: from + 7 * DAY }
  }
  const d = new Date(nowMs)
  return {
    from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000,
    to: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000,
  }
}

const better = (a: IndexedScore, b: IndexedScore) =>
  a.score !== b.score ? a.score > b.score : a.blockNumber !== b.blockNumber ? a.blockNumber < b.blockNumber : a.logIndex < b.logIndex

const toRow = (e: IndexedScore, rank: number): LeaderboardRow => ({
  rank,
  player: e.player,
  score: e.score,
  mode: e.mode,
  timestamp: e.timestamp,
  txHash: e.txHash,
})

/** Each wallet's best accepted score inside the window, ranked. */
export function rankPlayers(events: IndexedScore[], scope: Scope, mode: ModeFilter, nowMs: number): LeaderboardRow[] {
  const { from, to } = scopeRange(scope, nowMs)
  const best = new Map<string, IndexedScore>()
  for (const e of events) {
    if (e.timestamp < from || e.timestamp >= to) continue
    if (mode !== 'all' && e.mode !== mode) continue
    const key = e.player.toLowerCase()
    const cur = best.get(key)
    if (!cur || better(e, cur)) best.set(key, e)
  }
  return [...best.values()].sort((a, b) => (better(a, b) ? -1 : 1)).map((e, i) => toRow(e, i + 1))
}

export interface PageQuery {
  scope: Scope
  mode: ModeFilter
  page: number
  pageSize: number
  search?: string
  me?: string
}

export function buildLeaderboard(events: IndexedScore[], q: PageQuery, nowMs: number): LeaderboardPage {
  const ranked = rankPlayers(events, q.scope, q.mode, nowMs)
  const needle = q.search?.trim().toLowerCase() ?? ''
  const filtered = needle ? ranked.filter((r) => r.player.toLowerCase().includes(needle)) : ranked
  const pageSize = Math.min(50, Math.max(1, q.pageSize))
  const maxPage = Math.max(1, Math.ceil(filtered.length / pageSize))
  const page = Math.min(Math.max(1, q.page), maxPage)
  const meRow = q.me ? (ranked.find((r) => r.player.toLowerCase() === q.me?.toLowerCase()) ?? null) : null
  return {
    scope: q.scope,
    mode: q.mode,
    page,
    pageSize,
    total: filtered.length,
    rows: filtered.slice((page - 1) * pageSize, page * pageSize),
    me: meRow,
  }
}

/** Newest accepted submissions first. */
export function recentSubmissions(events: IndexedScore[], limit: number, player?: string): LeaderboardRow[] {
  const mine = player ? events.filter((e) => e.player.toLowerCase() === player.toLowerCase()) : events
  return mine
    .slice()
    .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
    .slice(0, limit)
    .map((e) => toRow(e, 0))
}

export function globalRank(events: IndexedScore[], address: string, nowMs: number): number | null {
  const row = rankPlayers(events, 'global', 'all', nowMs).find((r) => r.player.toLowerCase() === address.toLowerCase())
  return row ? row.rank : null
}

export function buildProfile(address: string, events: IndexedScore[], rec: PlayerRecord, nowMs: number): PlayerProfile {
  const mine = events.filter((e) => e.player.toLowerCase() === address.toLowerCase())
  const rank = globalRank(events, address, nowMs)
  const perMode = [0, 0, 0]
  for (const e of mine) if (e.mode >= 0 && e.mode <= 2) perMode[e.mode]++
  const topCount = Math.max(...perMode)
  const favoriteMode = mine.length === 0 ? null : perMode.indexOf(topCount)
  const dailyCount = perMode[2]

  const achievements: AchievementProgress[] = [
    {
      id: 'first-match',
      unlocked: rec.everMatched,
      progress: rec.everMatched ? 1 : 0,
      target: 1,
      detail: 'Finish a game the server verified.',
    },
    {
      id: 'combo-master',
      unlocked: rec.bestChain >= 4,
      progress: Math.min(rec.bestChain, 4),
      target: 4,
      detail: `Trigger a chain of 4. Best so far: x${rec.bestChain}.`,
    },
    {
      id: 'token-master',
      unlocked: rec.bestKindCount >= 6,
      progress: Math.min(rec.bestKindCount, 6),
      target: 6,
      detail: `Clear all six tokens in one game. Best so far: ${rec.bestKindCount} of 6.`,
    },
    {
      id: 'arc-champion',
      unlocked: rank === 1,
      progress: rank === 1 ? 1 : 0,
      target: 1,
      detail: rank ? `Hold the #1 global score. Current rank: #${rank}.` : 'Hold the #1 global score.',
    },
    {
      id: 'daily-challenger',
      unlocked: dailyCount >= 1,
      progress: Math.min(dailyCount, 1),
      target: 1,
      detail: 'Get a Daily Challenge score accepted onchain.',
    },
    {
      id: 'onchain-pioneer',
      unlocked: mine.length >= 1,
      progress: Math.min(mine.length, 1),
      target: 1,
      detail: 'Get any score accepted onchain.',
    },
  ]

  return {
    address,
    verifiedGames: rec.verifiedGames,
    acceptedSubmissions: mine.length,
    highestScore: mine.reduce((m, e) => Math.max(m, e.score), 0),
    favoriteMode,
    globalRank: rank,
    achievements,
    recent: recentSubmissions(events, 10, address),
  }
}
