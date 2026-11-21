/**
 * Database-backed session security tests, run against a real PostgreSQL.
 * They exercise the same code the Vercel function runs.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { recoverTypedDataAddress, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { dailyMessage, dayIdFor } from '../src/game/modes'
import { getPool, migrate } from '../server/db'
import { hit } from '../server/rateLimit'
import { CLAIM_TIMEOUT_MS, createSession, submitSession } from '../server/sessions'
import { SCORE_AUTHORIZATION_TYPES, type Authorization } from '../server/signing'
import { createTestDb, TEST_CONTRACT, testSigner } from './helpers/db'
import { playGreedy } from './helpers/play'

let db: Awaited<ReturnType<typeof createTestDb>>
beforeAll(async () => {
  db = await createTestDb()
})
afterAll(async () => {
  await db.drop()
})

const wallet = () => privateKeyToAccount(generatePrivateKey())
const q = <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => getPool().query<T>(sql, params).then((r) => r.rows)

/** Start a classic session that began two minutes ago, so a 60-move game fits inside its clock. */
async function startOld(addr: string, mode = 0) {
  const r = await createSession({ address: addr, mode }, Date.now() - 120_000)
  expect(r.status).toBe(200)
  return r.body as { sessionId: Hex; seed: number }
}

describe('migrations', () => {
  test('are idempotent and create the required tables and indexes', async () => {
    expect(await migrate()).toEqual([])
    const tables = (await q<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).map((t) => t.tablename)
    for (const t of ['sessions', 'authorizations', 'score_events', 'players', 'player_achievements', 'daily_challenges', 'indexer_state', 'rate_limits', 'schema_migrations']) {
      expect(tables).toContain(t)
    }
    const idx = (await q<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).map((i) => i.indexname)
    expect(idx).toContain('sessions_one_daily_per_wallet')
    expect(idx).toContain('score_events_session_idx')
    expect((await q('SELECT version FROM schema_migrations')).length).toBe(1)
  })

  test('concurrent migration runs do not conflict', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => migrate()))
    expect(results.flat()).toEqual([])
  })
})

describe('session consumption', () => {
  test('concurrent submissions settle the session exactly once', async () => {
    const player = wallet()
    const s = await startOld(player.address)
    const { moves, score } = playGreedy(s.seed, 60)
    const results = await Promise.all(Array.from({ length: 12 }, () => submitSession(s.sessionId, { moves })))
    const good = results.filter((r) => r.status === 200)
    expect(good.length).toBeGreaterThanOrEqual(1)
    for (const r of results) {
      if (r.status !== 200) expect(r.status).toBe(409)
      else expect(r.body.score).toBe(score)
    }
    const rows = await q<{ status: string; score: number }>('SELECT status, score FROM sessions WHERE id = $1', [s.sessionId])
    expect(rows[0]).toEqual({ status: 'validated', score })
    // The player was credited once, not once per request.
    const p = await q<{ verified_games: number }>('SELECT verified_games FROM players WHERE address = $1', [player.address.toLowerCase()])
    expect(p[0].verified_games).toBe(1)
    expect((await q('SELECT 1 FROM authorizations WHERE session_id = $1', [s.sessionId])).length).toBe(1)
  })

  test('a consumed session cannot be replayed with different moves or a forged score', async () => {
    const player = wallet()
    const s = await startOld(player.address)
    const { moves, score } = playGreedy(s.seed, 60)
    const first = await submitSession(s.sessionId, { moves })
    expect(first.status).toBe(200)
    const other = playGreedy(s.seed, 59)
    const again = await submitSession(s.sessionId, { moves: other.moves, score: 99_999 })
    expect(again.status).toBe(200)
    expect(again.body.score).toBe(score) // the stored result, never the new submission
    const p = await q<{ verified_games: number }>('SELECT verified_games FROM players WHERE address = $1', [player.address.toLowerCase()])
    expect(p[0].verified_games).toBe(1)
  })

  test('the client cannot choose its score', async () => {
    const s = await startOld(wallet().address)
    const { moves, score } = playGreedy(s.seed, 60)
    const r = await submitSession(s.sessionId, { moves, score: 90_000, finalScore: 90_000 })
    expect(r.body.score).toBe(score)
  })

  test('invalid or altered moves are rejected and the session is then closed for good', async () => {
    const s = await startOld(wallet().address)
    const { moves } = playGreedy(s.seed, 60)
    const bad = moves.map((m, i) => (i === 3 ? { ...m, a: 0, b: 35 } : m)) // not adjacent
    const r = await submitSession(s.sessionId, { moves: bad })
    expect(r.status).toBe(422)
    const retry = await submitSession(s.sessionId, { moves })
    expect(retry.status).toBe(409)
    expect((await q<{ status: string }>('SELECT status FROM sessions WHERE id = $1', [s.sessionId]))[0].status).toBe('rejected')
  })

  test('an incomplete Classic game is rejected', async () => {
    const s = await startOld(wallet().address)
    const r = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 30).moves })
    expect(r.status).toBe(422)
  })

  test('malformed bodies and unknown sessions never claim a session', async () => {
    const s = await startOld(wallet().address)
    expect((await submitSession(s.sessionId, { moves: 'nope' })).status).toBe(400)
    expect((await submitSession(s.sessionId, null)).status).toBe(400)
    expect((await q<{ status: string }>('SELECT status FROM sessions WHERE id = $1', [s.sessionId]))[0].status).toBe('active')
    expect((await submitSession(`0x${'ab'.repeat(32)}`, { moves: [] })).status).toBe(404)
  })

  test('moves timestamped in the future are rejected', async () => {
    const r0 = await createSession({ address: wallet().address, mode: 0 }) // starts now
    const s = r0.body as { sessionId: Hex; seed: number }
    const r = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 60).moves })
    expect(r.status).toBe(422)
  })

  test('Time Attack cannot be submitted before its clock ran out', async () => {
    const r0 = await createSession({ address: wallet().address, mode: 1 }, Date.now() - 20_000)
    const s = r0.body as { sessionId: Hex; seed: number }
    const r = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 10).moves })
    expect(r.status).toBe(422)
  })

  test('a fresh claim blocks others, a stale claim can be taken over', async () => {
    const s = await startOld(wallet().address)
    const { moves } = playGreedy(s.seed, 60)
    await q("UPDATE sessions SET status = 'validating', claimed_at_ms = $2 WHERE id = $1", [s.sessionId, Date.now()])
    expect((await submitSession(s.sessionId, { moves })).status).toBe(409)
    await q("UPDATE sessions SET claimed_at_ms = $2 WHERE id = $1", [s.sessionId, Date.now() - CLAIM_TIMEOUT_MS - 5000])
    expect((await submitSession(s.sessionId, { moves })).status).toBe(200)
  })
})

describe('Daily Challenge', () => {
  const dayId = () => dayIdFor(Date.now())
  const sign = (w: ReturnType<typeof wallet>) => w.signMessage({ message: dailyMessage(dayId(), w.address) })

  test('concurrent starts for one wallet create exactly one session', async () => {
    const w = wallet()
    const signature = await sign(w)
    const results = await Promise.all(Array.from({ length: 10 }, () => createSession({ address: w.address, mode: 2, signature })))
    expect(results.filter((r) => r.status === 200).length).toBe(1)
    expect(results.filter((r) => r.status === 409).length).toBe(9)
    expect((await q('SELECT 1 FROM sessions WHERE player = $1 AND mode = 2', [w.address.toLowerCase()])).length).toBe(1)
  })

  test('different wallets share the same board seed', async () => {
    const a = wallet()
    const b = wallet()
    const ra = await createSession({ address: a.address, mode: 2, signature: await sign(a) })
    const rb = await createSession({ address: b.address, mode: 2, signature: await sign(b) })
    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
    expect(ra.body.seed).toBe(rb.body.seed)
    expect((await q('SELECT 1 FROM daily_challenges WHERE day_id = $1', [dayId()])).length).toBe(1)
  })

  test('a signature from another wallet or none is refused', async () => {
    const a = wallet()
    const b = wallet()
    expect((await createSession({ address: a.address, mode: 2, signature: await sign(b) })).status).toBe(401)
    expect((await createSession({ address: a.address, mode: 2 })).status).toBe(400)
  })

  test('the signed authorization carries the day as its challenge id', async () => {
    const w = wallet()
    const started = await createSession({ address: w.address, mode: 2, signature: await sign(w) }, Date.now() - 120_000)
    const s = started.body as { sessionId: Hex; seed: number }
    const r = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 60).moves })
    expect(r.status).toBe(200)
    expect((r.body.authorization as Authorization).challengeId).toBe(dayIdFor(Date.now() - 120_000))
  })
})

describe('score authorization signatures', () => {
  test('are bound to the player, session and score, and come from the trusted signer', async () => {
    const w = wallet()
    const s = await startOld(w.address)
    const { moves, score } = playGreedy(s.seed, 60)
    const r = await submitSession(s.sessionId, { moves })
    const auth = r.body.authorization as Authorization
    expect(auth.player).toBe(w.address.toLowerCase())
    expect(auth.sessionId).toBe(s.sessionId)
    expect(auth.score).toBe(String(score))
    const message = {
      player: auth.player as Hex,
      sessionId: auth.sessionId as Hex,
      score: BigInt(auth.score),
      gameMode: auth.gameMode,
      challengeId: auth.challengeId,
      deadline: BigInt(auth.deadline),
    }
    const domain = { name: 'ArcMatch36Score', version: '1', chainId: 5042002, verifyingContract: TEST_CONTRACT as Hex }
    const recover = (m: typeof message) =>
      recoverTypedDataAddress({ domain, types: SCORE_AUTHORIZATION_TYPES, primaryType: 'ScoreAuthorization', message: m, signature: auth.signature as Hex })
    expect(await recover(message)).toBe(testSigner.address)
    expect(await recover({ ...message, score: message.score + 1n })).not.toBe(testSigner.address)
    expect(await recover({ ...message, player: wallet().address })).not.toBe(testSigner.address)
  })
})

describe('persistent rate limiting', () => {
  test('counts concurrent requests atomically and resets with the window', async () => {
    const now = 1_000_000
    const results = await Promise.all(Array.from({ length: 30 }, () => hit('session', 'ip-a', now)))
    expect(results.filter((r) => r.ok).length).toBe(10)
    expect((await hit('session', 'ip-b', now)).ok).toBe(true) // other clients are unaffected
    expect((await hit('session', 'ip-a', now + 61_000)).ok).toBe(true)
  })

  test('raw addresses are not stored', async () => {
    await hit('read', '203.0.113.9')
    const keys = (await q<{ key: string }>('SELECT key FROM rate_limits')).map((r) => r.key)
    expect(keys.some((k) => k.includes('203.0.113.9'))).toBe(false)
  })
})

describe('persistence', () => {
  test('state survives a fresh connection pool', async () => {
    const w = wallet()
    const s = await startOld(w.address)
    const { closePool } = await import('../server/db')
    await closePool()
    const rows = await q<{ player: string }>('SELECT player FROM sessions WHERE id = $1', [s.sessionId])
    expect(rows[0].player).toBe(w.address.toLowerCase())
  })
})
