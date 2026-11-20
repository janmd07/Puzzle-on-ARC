import { describe, expect, test } from 'bun:test'
import type { IndexedScore } from '../src/lib/indexTypes'
import { buildLeaderboard, buildProfile, globalRank, rankPlayers, recentSubmissions, scopeRange } from '../server/leaderboard'
import { createLimiter } from '../server/rateLimit'
import { emptyPlayer } from '../server/store'

// Wednesday 2026-11-18 12:00 UTC
const NOW = Date.UTC(2026, 10, 18, 12, 0, 0)
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000)
const A = '0x' + 'a'.repeat(40)
const B = '0x' + 'b'.repeat(40)
const C = '0x' + 'c'.repeat(40)

let n = 0
const ev = (player: string, score: number, mode: number, iso: string): IndexedScore => ({
  player,
  sessionId: '0x' + String(++n).padStart(64, '0'),
  score,
  mode,
  timestamp: sec(iso),
  blockNumber: n,
  txHash: '0x' + String(n).padStart(64, 'f'),
  logIndex: 0,
})

const events = [
  ev(A, 3000, 0, '2026-11-18T08:00:00Z'), // today
  ev(A, 5000, 0, '2026-11-10T08:00:00Z'), // last week
  ev(B, 4000, 1, '2026-11-17T08:00:00Z'), // this week (Mon 16th)
  ev(C, 2500, 2, '2026-11-18T09:00:00Z'), // today, daily mode
  ev(B, 1000, 0, '2026-10-30T08:00:00Z'), // last month
]

describe('scope windows', () => {
  test('daily, weekly (Monday start) and monthly are UTC', () => {
    const d = scopeRange('daily', NOW)
    expect(d.from).toBe(sec('2026-11-18T00:00:00Z'))
    expect(scopeRange('weekly', NOW).from).toBe(sec('2026-11-16T00:00:00Z'))
    expect(scopeRange('monthly', NOW).from).toBe(sec('2026-11-01T00:00:00Z'))
    expect(scopeRange('monthly', NOW).to).toBe(sec('2026-12-01T00:00:00Z'))
  })
})

describe('leaderboard', () => {
  test('keeps each wallet\u2019s best score and ranks by score', () => {
    const rows = rankPlayers(events, 'global', 'all', NOW)
    expect(rows.map((r) => [r.player, r.score, r.rank])).toEqual([
      [A, 5000, 1],
      [B, 4000, 2],
      [C, 2500, 3],
    ])
  })

  test('daily, weekly and monthly scopes only count events inside the window', () => {
    expect(rankPlayers(events, 'daily', 'all', NOW).map((r) => r.player)).toEqual([A, C])
    expect(rankPlayers(events, 'weekly', 'all', NOW).map((r) => r.player)).toEqual([B, A, C])
    expect(rankPlayers(events, 'monthly', 'all', NOW).map((r) => r.player)).toEqual([A, B, C])
    expect(rankPlayers(events, 'weekly', 'all', NOW).find((r) => r.player === A)?.score).toBe(3000)
  })

  test('mode filter separates Classic, Time Attack and Daily', () => {
    expect(rankPlayers(events, 'global', 0, NOW).map((r) => r.player)).toEqual([A, B])
    expect(rankPlayers(events, 'global', 1, NOW).map((r) => r.player)).toEqual([B])
    expect(rankPlayers(events, 'global', 2, NOW).map((r) => r.player)).toEqual([C])
  })

  test('search keeps true ranks, pagination clamps and me row is returned', () => {
    const q = { scope: 'global' as const, mode: 'all' as const, page: 1, pageSize: 2 }
    const p1 = buildLeaderboard(events, q, NOW)
    expect(p1.total).toBe(3)
    expect(p1.rows.length).toBe(2)
    const p2 = buildLeaderboard(events, { ...q, page: 99 }, NOW)
    expect(p2.page).toBe(2)
    expect(p2.rows.map((r) => r.player)).toEqual([C])
    const s = buildLeaderboard(events, { ...q, search: 'CCCC', me: B }, NOW)
    expect(s.rows).toHaveLength(1)
    expect(s.rows[0].rank).toBe(3)
    expect(s.me?.rank).toBe(2)
  })

  test('empty index gives an empty page, not fake rows', () => {
    const page = buildLeaderboard([], { scope: 'global', mode: 'all', page: 1, pageSize: 10 }, NOW)
    expect(page.total).toBe(0)
    expect(page.rows).toEqual([])
  })

  test('recent submissions are newest first and carry real hashes', () => {
    const r = recentSubmissions(events, 3)
    expect(r[0].txHash).toBe(events[4].txHash)
    expect(r.every((x) => x.txHash.startsWith('0x'))).toBe(true)
  })
})

describe('profiles and achievements', () => {
  test('new wallet has nothing unlocked', () => {
    const p = buildProfile('0x' + 'd'.repeat(40), events, emptyPlayer(), NOW)
    expect(p.acceptedSubmissions).toBe(0)
    expect(p.globalRank).toBeNull()
    expect(p.achievements.every((a) => !a.unlocked)).toBe(true)
  })

  test('achievements come from verified games and accepted onchain scores', () => {
    const rec = { ...emptyPlayer(), verifiedGames: 3, everMatched: true, bestChain: 4, bestKindCount: 5 }
    const p = buildProfile(A, events, rec, NOW)
    const get = (id: string) => p.achievements.find((a) => a.id === id)
    expect(p.highestScore).toBe(5000)
    expect(p.globalRank).toBe(1)
    expect(get('first-match')?.unlocked).toBe(true)
    expect(get('combo-master')?.unlocked).toBe(true)
    expect(get('token-master')?.unlocked).toBe(false)
    expect(get('token-master')?.progress).toBe(5)
    expect(get('arc-champion')?.unlocked).toBe(true)
    expect(get('daily-challenger')?.unlocked).toBe(false)
    expect(get('onchain-pioneer')?.unlocked).toBe(true)
    expect(p.favoriteMode).toBe(0)
    expect(globalRank(events, C, NOW)).toBe(3)
  })

  test('daily challenger unlocks only after an accepted daily score', () => {
    const p = buildProfile(C, events, emptyPlayer(), NOW)
    expect(p.achievements.find((a) => a.id === 'daily-challenger')?.unlocked).toBe(true)
    expect(p.favoriteMode).toBe(2)
  })
})

describe('rate limiter', () => {
  test('blocks after the limit and recovers after the window', () => {
    const l = createLimiter(3, 1000)
    expect([1, 2, 3].every(() => l.check('k', 0).ok)).toBe(true)
    const blocked = l.check('k', 10)
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThan(0)
    expect(l.check('other', 10).ok).toBe(true)
    expect(l.check('k', 1500).ok).toBe(true)
  })
})
