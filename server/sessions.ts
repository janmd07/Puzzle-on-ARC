/**
 * Game sessions and score authorization, backed by PostgreSQL.
 *
 * Anti-cheat rules (all enforced in the database, not in memory):
 * - A session is bound to the wallet that started it.
 * - Exactly one request can claim a session for validation (compare-and-set on status).
 * - The server replays every move with the shared engine and computes the score itself.
 * - A validated or rejected session never validates again; asking again returns the stored result.
 * - Daily Challenge allows one session per wallet per UTC day (partial unique index).
 */
import { randomBytes } from 'node:crypto'
import { isAddress, keccak256, recoverMessageAddress, toHex, type Hex } from 'viem'
import type pg from 'pg'
import { GAME_MODE, MODES, TIME_ATTACK_GRACE_MS, dailyMessage, dayEndsAt, dayIdFor, isGameMode, type GameMode } from '../src/game/modes.js'
import { parseMoves, replay } from '../src/game/replay.js'
import { countKinds } from '../src/game/engine.js'
import { getPool, withTx } from './db.js'
import { getConfig } from './env.js'
import { emptyPlayer, type PlayerRecord } from './leaderboard.js'
import { signAuthorization } from './signing.js'

export const MAX_SCORE = 100_000
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000
/** A claim older than this is considered abandoned (crashed function) and may be taken over. */
export const CLAIM_TIMEOUT_MS = 2 * 60 * 1000
/** Unfinished games kept per wallet. Older ones are discarded, never counted as submissions. */
const MAX_ACTIVE_PER_PLAYER = 20

export interface ApiResult {
  status: number
  body: Record<string, unknown>
}
const ok = (body: Record<string, unknown>): ApiResult => ({ status: 200, body: { ok: true, ...body } })
const fail = (status: number, error: string): ApiResult => ({ status, body: { ok: false, error } })

interface SessionRow {
  id: string
  player: string
  mode: number
  seed: string
  day_id: number
  started_at_ms: string
  status: 'active' | 'validating' | 'validated' | 'rejected'
  claimed_at_ms: string | null
  score: number | null
  error: string | null
}
const COLUMNS = 'id, player, mode, seed, day_id, started_at_ms, status, claimed_at_ms, score, error'

function dailySeed(dayId: number): number {
  const hash = keccak256(toHex(`${getConfig().signerKey}:daily:${dayId}`))
  return Number(BigInt(hash.slice(0, 10)) & 0xffffffffn)
}

export async function createSession(body: Record<string, unknown>, now = Date.now()): Promise<ApiResult> {
  const { address, mode, signature } = body
  if (typeof address !== 'string' || !isAddress(address)) return fail(400, 'A valid wallet address is required.')
  if (!isGameMode(mode)) return fail(400, 'Unknown game mode.')
  const player = address.toLowerCase()
  const dayId = dayIdFor(now)
  let seed = randomBytes(4).readUInt32BE(0)

  if (mode === GAME_MODE.DAILY) {
    if (typeof signature !== 'string') return fail(400, 'Sign the daily challenge message to start.')
    try {
      const recovered = await recoverMessageAddress({ message: dailyMessage(dayId, address), signature: signature as Hex })
      if (recovered.toLowerCase() !== player) return fail(401, 'That signature is not from this wallet.')
    } catch {
      return fail(401, 'Could not verify the wallet signature.')
    }
    seed = dailySeed(dayId)
  } else {
    // Classic and Time Attack are unlimited. Unfinished (never submitted) games only count against a
    // small housekeeping cap, and the oldest ones are dropped to make room instead of blocking the player.
    await getPool().query(
      `DELETE FROM sessions WHERE id IN (
         SELECT id FROM sessions WHERE player = $1 AND status = 'active' AND mode <> 2
         ORDER BY started_at_ms DESC OFFSET $2)`,
      [player, MAX_ACTIVE_PER_PLAYER - 1],
    )
  }

  const id = toHex(randomBytes(32))
  try {
    await withTx(async (c) => {
      if (mode === GAME_MODE.DAILY) {
        await c.query('INSERT INTO daily_challenges (day_id, seed) VALUES ($1, $2) ON CONFLICT (day_id) DO NOTHING', [dayId, seed])
      }
      await c.query(
        "INSERT INTO sessions (id, player, mode, seed, day_id, started_at_ms, status) VALUES ($1, $2, $3, $4, $5, $6, 'active')",
        [id, player, mode, seed, dayId, now],
      )
    })
  } catch (e) {
    // The partial unique index (player, day_id) WHERE mode = 2 makes concurrent daily starts safe.
    if ((e as { code?: string }).code === '23505') return fail(409, 'You already started today\u2019s challenge. Come back tomorrow.')
    throw e
  }
  const config = MODES[mode as GameMode]
  return ok({
    sessionId: id,
    seed,
    mode,
    dayId,
    maxMoves: config.maxMoves,
    durationMs: config.durationMs,
    startedAt: now,
    endsAt: mode === GAME_MODE.DAILY ? dayEndsAt(dayId) : null,
  })
}

async function reissue(row: SessionRow): Promise<ApiResult> {
  const score = row.score ?? 0
  const auth = await signAuthorization({ id: row.id, player: row.player, mode: row.mode, dayId: row.day_id, score })
  await getPool().query(
    `INSERT INTO authorizations (session_id, player, score, game_mode, challenge_id, deadline, signature)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (session_id) DO UPDATE SET deadline = EXCLUDED.deadline, signature = EXCLUDED.signature,
       issued_count = authorizations.issued_count + 1, updated_at = now()`,
    [row.id, row.player, score, row.mode, auth.challengeId, auth.deadline, auth.signature],
  )
  return ok({ score, authorization: auth })
}

function respondToState(row: SessionRow, now: number): Promise<ApiResult> | ApiResult {
  if (row.status === 'validated') return reissue(row)
  if (row.status === 'rejected') return fail(409, row.error ?? 'This session was rejected.')
  if (row.status === 'validating' && now - Number(row.claimed_at_ms ?? 0) < CLAIM_TIMEOUT_MS) {
    return fail(409, 'This session is being validated. Try again in a moment.')
  }
  return fail(409, 'This session cannot be submitted right now.')
}

export async function submitSession(id: string, body: Record<string, unknown> | null, now = Date.now()): Promise<ApiResult> {
  const pool = getPool()
  const found = await pool.query<SessionRow>(`SELECT ${COLUMNS} FROM sessions WHERE id = $1`, [id])
  const current = found.rows[0]
  if (!current) return fail(404, 'Session not found or expired.')
  if (current.status !== 'active' && !(current.status === 'validating' && now - Number(current.claimed_at_ms ?? 0) >= CLAIM_TIMEOUT_MS)) {
    return respondToState(current, now)
  }

  const moves = body ? parseMoves(body.moves) : null
  if (!moves) return fail(400, 'Invalid move list.')

  // Atomic claim: only one request moves the session to 'validating'.
  const claimed = await pool.query<SessionRow>(
    `UPDATE sessions SET status = 'validating', claimed_at_ms = $2
     WHERE id = $1 AND (status = 'active' OR (status = 'validating' AND claimed_at_ms < $3))
     RETURNING ${COLUMNS}`,
    [id, now, now - CLAIM_TIMEOUT_MS],
  )
  const row = claimed.rows[0]
  if (!row) {
    const again = await pool.query<SessionRow>(`SELECT ${COLUMNS} FROM sessions WHERE id = $1`, [id])
    return again.rows[0] ? respondToState(again.rows[0], now) : fail(404, 'Session not found or expired.')
  }

  const movesJson = JSON.stringify(moves)
  const reject = async (error: string): Promise<ApiResult> => {
    await pool.query(
      "UPDATE sessions SET status = 'rejected', error = $2, moves = $3::jsonb WHERE id = $1 AND status = 'validating' AND claimed_at_ms = $4",
      [id, error, movesJson, now],
    )
    return fail(422, error)
  }

  const mode = row.mode as GameMode
  const startedAt = Number(row.started_at_ms)
  const elapsed = now - startedAt
  const config = MODES[mode]
  const lastT = moves.length > 0 ? moves[moves.length - 1].t : 0
  if (lastT > elapsed + TIME_ATTACK_GRACE_MS) return reject('Move timing does not match the session clock.')
  if (mode === GAME_MODE.TIME_ATTACK && elapsed < config.durationMs - TIME_ATTACK_GRACE_MS) {
    return reject('The Time Attack clock had not finished yet.')
  }
  if (elapsed > SESSION_TTL_MS) return reject('This session expired.')

  const result = replay(mode, Number(row.seed), moves)
  if (!result.ok) return reject(result.error)
  if (result.score <= 0 || result.score > MAX_SCORE) return reject('Score is outside the accepted range.')

  const auth = await signAuthorization({ id: row.id, player: row.player, mode, dayId: row.day_id, score: result.score }, now)
  const stats = result.state
  const committed = await withTx(async (c: pg.PoolClient) => {
    const done = await c.query(
      `UPDATE sessions SET status = 'validated', score = $2, moves = $3::jsonb, stats = $4::jsonb, validated_at = now()
       WHERE id = $1 AND status = 'validating' AND claimed_at_ms = $5`,
      [id, result.score, movesJson, JSON.stringify({ matches: stats.matches, bestChain: stats.bestChain, combos: stats.combos, specialsUsed: stats.specialsUsed, kindsMask: stats.kindsMask }), now],
    )
    if (done.rowCount !== 1) return false
    await c.query(
      `INSERT INTO players (address, verified_games, best_chain, best_kind_count, ever_matched, ever_combo)
       VALUES ($1, 1, $2, $3, $4, $5)
       ON CONFLICT (address) DO UPDATE SET
         verified_games = players.verified_games + 1,
         best_chain = GREATEST(players.best_chain, EXCLUDED.best_chain),
         best_kind_count = GREATEST(players.best_kind_count, EXCLUDED.best_kind_count),
         ever_matched = players.ever_matched OR EXCLUDED.ever_matched,
         ever_combo = players.ever_combo OR EXCLUDED.ever_combo,
         updated_at = now()`,
      [row.player, stats.bestChain, countKinds(stats.kindsMask), stats.matches > 0, stats.combos > 0],
    )
    await c.query(
      `INSERT INTO authorizations (session_id, player, score, game_mode, challenge_id, deadline, signature)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (session_id) DO UPDATE SET deadline = EXCLUDED.deadline, signature = EXCLUDED.signature,
         issued_count = authorizations.issued_count + 1, updated_at = now()`,
      [row.id, row.player, result.score, mode, auth.challengeId, auth.deadline, auth.signature],
    )
    return true
  })
  if (!committed) return fail(409, 'This session was settled by another request.')
  return ok({ score: result.score, authorization: auth })
}

export async function getPlayer(address: string): Promise<PlayerRecord> {
  const { rows } = await getPool().query<{ verified_games: number; best_chain: number; best_kind_count: number; ever_matched: boolean; ever_combo: boolean }>(
    'SELECT verified_games, best_chain, best_kind_count, ever_matched, ever_combo FROM players WHERE address = $1',
    [address.toLowerCase()],
  )
  const r = rows[0]
  return r
    ? { verifiedGames: r.verified_games, bestChain: r.best_chain, bestKindCount: r.best_kind_count, everMatched: r.ever_matched, everCombo: r.ever_combo }
    : emptyPlayer()
}

/** Record achievements the profile shows as unlocked. Insert-only, so unlock times never change. */
export async function recordAchievements(address: string, unlockedIds: string[]): Promise<void> {
  if (unlockedIds.length === 0) return
  await getPool().query(
    'INSERT INTO player_achievements (address, achievement_id) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING',
    [address.toLowerCase(), unlockedIds],
  )
}

/** Housekeeping run by the cron job: drop abandoned non-daily sessions. Daily rows are kept for the one-run rule. */
export async function maintenance(now = Date.now()): Promise<{ sessionsDeleted: number }> {
  const del = await getPool().query("DELETE FROM sessions WHERE status = 'active' AND mode <> 2 AND started_at_ms < $1", [now - 24 * 3600_000])
  await getPool().query('DELETE FROM rate_limits WHERE reset_at_ms < $1', [now - 3600_000])
  return { sessionsDeleted: del.rowCount ?? 0 }
}

/** Where one session stands, including its on-chain record once the indexer has seen it. */
export async function sessionStatus(id: string): Promise<ApiResult> {
  const { rows } = await getPool().query<{
    id: string
    player: string
    mode: number
    status: string
    score: number | null
    tx_hash: string | null
    block_number: string | null
    block_timestamp: string | null
  }>(
    `SELECT s.id, s.player, s.mode, s.status, s.score, e.tx_hash, e.block_number, e.block_timestamp
       FROM sessions s LEFT JOIN score_events e ON e.session_id = s.id WHERE s.id = $1`,
    [id],
  )
  const r = rows[0]
  if (!r) return fail(404, 'Session not found or expired.')
  return ok({
    sessionId: r.id,
    player: r.player,
    mode: r.mode,
    status: r.status,
    score: r.score,
    onchain: r.tx_hash ? { txHash: r.tx_hash, blockNumber: Number(r.block_number), timestamp: Number(r.block_timestamp) } : null,
  })
}

/** Verified scores that are not on-chain yet, newest first. A failed transaction never loses one. */
export async function listPending(address: string): Promise<ApiResult> {
  const { rows } = await getPool().query<{ id: string; mode: number; score: number; validated_at: Date }>(
    `SELECT s.id, s.mode, s.score, s.validated_at FROM sessions s
      WHERE s.player = $1 AND s.status = 'validated'
        AND NOT EXISTS (SELECT 1 FROM score_events e WHERE e.session_id = s.id)
      ORDER BY s.validated_at DESC LIMIT 20`,
    [address.toLowerCase()],
  )
  return ok({ pending: rows.map((r) => ({ sessionId: r.id, mode: r.mode, score: r.score, validatedAt: r.validated_at.getTime() })) })
}
