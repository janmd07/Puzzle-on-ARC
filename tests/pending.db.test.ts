/** Unlimited play and never losing a verified score, against a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { Hex } from 'viem'
import { getPool } from '../server/db'
import { createSession, listPending, sessionStatus, submitSession } from '../server/sessions'
import { createTestDb } from './helpers/db'
import { playGreedy } from './helpers/play'

let db: Awaited<ReturnType<typeof createTestDb>>
beforeAll(async () => {
  db = await createTestDb()
})
afterAll(async () => {
  await db.drop()
})
const wallet = () => privateKeyToAccount(generatePrivateKey())

async function verifiedGame(addr: string, mode = 0) {
  const r = await createSession({ address: addr, mode }, Date.now() - 120_000)
  const s = r.body as { sessionId: Hex; seed: number }
  const done = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 60).moves })
  expect(done.status).toBe(200)
  return { sessionId: s.sessionId, score: done.body.score as number }
}

describe('unlimited Classic and Time Attack', () => {
  test('a wallet can start and verify many games in a row, each with its own authorization', async () => {
    const w = wallet()
    const ids = new Set<string>()
    for (let i = 0; i < 6; i++) ids.add((await verifiedGame(w.address)).sessionId)
    for (let i = 0; i < 3; i++) {
      const r = await createSession({ address: w.address, mode: 1 }, Date.now() - 120_000)
      expect(r.status).toBe(200)
      const s = r.body as { sessionId: Hex; seed: number }
      const done = await submitSession(s.sessionId, { moves: playGreedy(s.seed, 20).moves })
      expect(done.status).toBe(200)
      ids.add(s.sessionId)
    }
    expect(ids.size).toBe(9)
    const auths = await getPool().query('SELECT count(*)::int AS n FROM authorizations WHERE player = $1', [w.address.toLowerCase()])
    expect(auths.rows[0].n).toBe(9)
  })

  test('abandoning games never blocks new ones: the oldest unfinished games are dropped, verified ones are kept', async () => {
    const w = wallet()
    const kept = await verifiedGame(w.address)
    for (let i = 0; i < 30; i++) expect((await createSession({ address: w.address, mode: 0 })).status).toBe(200)
    const active = await getPool().query("SELECT count(*)::int AS n FROM sessions WHERE player = $1 AND status = 'active'", [w.address.toLowerCase()])
    expect(active.rows[0].n).toBeLessThanOrEqual(20)
    expect((await sessionStatus(kept.sessionId)).status).toBe(200)
  })
})

describe('a failed transaction never loses a verified score', () => {
  test('verified games that are not on-chain are listed for the wallet, newest first', async () => {
    const w = wallet()
    const a = await verifiedGame(w.address)
    const b = await verifiedGame(w.address)
    const p = (await listPending(w.address)).body.pending as { sessionId: string; score: number }[]
    expect(p.map((x) => x.sessionId).sort()).toEqual([a.sessionId, b.sessionId].sort())
    expect((await listPending(wallet().address)).body.pending).toEqual([])
  })

  test('the approval can be fetched again for the same session, with the same score', async () => {
    const w = wallet()
    const g = await verifiedGame(w.address)
    const again = await submitSession(g.sessionId, { moves: [] })
    expect(again.status).toBe(200)
    expect(again.body.score).toBe(g.score)
    expect((again.body.authorization as { player: string }).player).toBe(w.address.toLowerCase())
  })

  test('once the contract event is indexed the score leaves the pending list and shows its transaction', async () => {
    const w = wallet()
    const g = await verifiedGame(w.address)
    await getPool().query(
      "INSERT INTO score_events (tx_hash, log_index, block_number, player, session_id, score, mode, block_timestamp) VALUES ($1, 0, 100, $2, $3, $4, 0, 1700000000)",
      [`0x${'ab'.repeat(32)}`, w.address.toLowerCase(), g.sessionId, g.score],
    )
    expect((await listPending(w.address)).body.pending).toEqual([])
    const st = await sessionStatus(g.sessionId)
    expect((st.body.onchain as { txHash: string }).txHash).toBe(`0x${'ab'.repeat(32)}`)
  })

  test('rejected and unfinished sessions are not offered for submission', async () => {
    const w = wallet()
    const r = await createSession({ address: w.address, mode: 0 })
    expect(r.status).toBe(200)
    expect((await listPending(w.address)).body.pending).toEqual([])
  })
})
