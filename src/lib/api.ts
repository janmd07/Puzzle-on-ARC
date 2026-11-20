import type { GameMode } from '@/game/modes'
import type { MoveRecord } from '@/game/replay'
import type { IndexerStatus, LeaderboardPage, LeaderboardRow, ModeFilter, PlayerProfile, Scope } from './indexTypes'

export interface SessionInfo {
  sessionId: `0x${string}`
  seed: number
  mode: GameMode
  dayId: number
  maxMoves: number
  durationMs: number
  startedAt: number
  endsAt: number | null
}

export interface Authorization {
  player: `0x${string}`
  sessionId: `0x${string}`
  score: string
  gameMode: number
  challengeId: number
  deadline: string
  signature: `0x${string}`
}

interface ApiFail {
  ok: false
  error: string
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the score server. Check your connection.')
  }
  const data = (await res.json().catch(() => null)) as (T & { ok: true }) | ApiFail | null
  if (!data || !data.ok) throw new Error((data)?.error ?? 'The score server returned an error.')
  return data
}

export { dailyMessage } from '@/game/modes'

export async function startSession(address: string, mode: GameMode, signature?: string): Promise<SessionInfo> {
  return post<SessionInfo & { ok: true }>('/session', { address, mode, signature })
}

export async function submitMoves(sessionId: string, moves: MoveRecord[]) {
  return post<{ ok: true; score: number; authorization: Authorization }>(`/session/${sessionId}/submit`, { moves })
}

export async function getHealth(): Promise<{ dayId: number; dayEndsAt: number; signer: string } | null> {
  try {
    const res = await fetch('/api/health')
    if (!res.ok) return null
    return (await res.json()) as { dayId: number; dayEndsAt: number; signer: string }
  } catch {
    return null
  }
}

/* ------------------------------------------------------------- indexed reads */


async function get<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`)
  } catch {
    throw new Error('Could not reach the score server.')
  }
  const data = (await res.json().catch(() => null)) as (T & { ok: boolean; error?: string }) | null
  if (!data || !data.ok) throw new Error(data?.error ?? 'The score server returned an error.')
  return data
}

export interface LeaderboardQuery {
  scope: Scope
  mode: ModeFilter
  page: number
  pageSize?: number
  search?: string
  me?: string
}

export async function getLeaderboard(q: LeaderboardQuery) {
  const p = new URLSearchParams({ scope: q.scope, mode: String(q.mode), page: String(q.page), pageSize: String(q.pageSize ?? 10) })
  if (q.search) p.set('search', q.search)
  if (q.me) p.set('me', q.me)
  return get<LeaderboardPage & { status: IndexerStatus }>(`/leaderboard?${p.toString()}`)
}

export async function getRecent() {
  return get<{ rows: LeaderboardRow[]; status: IndexerStatus }>('/recent')
}

export async function getProfile(address: string) {
  return get<{ profile: PlayerProfile; status: IndexerStatus }>(`/profile/${address}`)
}

/** Asks the indexer to read new blocks now, so a just-confirmed score shows up quickly. */
export async function refreshIndex() {
  return post<{ ok: true; status: IndexerStatus }>('/index/refresh', {})
}
