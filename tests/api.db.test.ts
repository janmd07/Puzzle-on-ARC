/**
 * API tests: the real request handler (the code Vercel runs) against a real PostgreSQL and a fake
 * JSON-RPC server that speaks the actual Arc log format through viem.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { encodeAbiParameters, encodeEventTopics, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { getPool } from '../server/db'
import { handle } from '../server/handler'
import { EVENT } from '../server/indexer'
import { createTestDb, TEST_CONTRACT, testSigner } from './helpers/db'
import { playGreedy } from './helpers/play'

declare const Bun: {
  serve(o: { port: number; fetch: (r: Request) => Response | Promise<Response> }): { port: number; stop(): void }
}

const PLAYER = '0x00000000000000000000000000000000000000b2'
const SESSION = `0x${'cd'.repeat(32)}`
const TX = `0x${'ef'.repeat(32)}`
let rpcCalls = 0
let db: Awaited<ReturnType<typeof createTestDb>>
let rpc: { port: number; stop(): void }

function fakeLog() {
  const topics = encodeEventTopics({ abi: [EVENT], eventName: 'ScoreSubmitted', args: { player: PLAYER, sessionId: SESSION as Hex } })
  const data = encodeAbiParameters([{ type: 'uint256' }, { type: 'uint8' }, { type: 'uint256' }], [4321n, 0, BigInt(Math.floor(Date.now() / 1000))])
  return {
    address: TEST_CONTRACT,
    topics,
    data,
    blockNumber: '0x1f4',
    transactionHash: TX,
    transactionIndex: '0x0',
    blockHash: `0x${'11'.repeat(32)}`,
    logIndex: '0x0',
    removed: false,
  }
}

beforeAll(async () => {
  db = await createTestDb()
  rpc = Bun.serve({
    port: 0,
    async fetch(req) {
      const { id, method, params } = (await req.json()) as { id: number; method: string; params: [{ fromBlock: string; toBlock: string }] }
      rpcCalls++
      let result: unknown = null
      if (method === 'eth_blockNumber') result = '0x258' // 600
      if (method === 'eth_getLogs') {
        const from = Number(params[0].fromBlock)
        const to = Number(params[0].toBlock)
        result = from <= 500 && to >= 500 ? [fakeLog()] : []
      }
      return Response.json({ jsonrpc: '2.0', id, result })
    },
  })
  process.env.RPC_URL_Arc_Testnet = `http://127.0.0.1:${rpc.port}`
  process.env.INDEX_START_BLOCK = '400'
  process.env.CRON_SECRET = 'cron-secret-for-tests'
})
afterAll(async () => {
  rpc.stop()
  await db.drop()
})

let ipCounter = 0
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await handle(
    new Request(`https://puzzle-on-arc.test${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${(ipCounter++ % 250) + 1}`, ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
  return { status: res.status, headers: res.headers, json: (await res.json().catch(() => null)) as ReturnType<typeof JSON.parse> | null }
}

describe('health and configuration', () => {
  test('health reports the trusted signer, contract and chain', async () => {
    const r = await call('GET', '/api/health')
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ ok: true, signer: testSigner.address, chainId: 5042002, db: 'ok' })
    expect(r.json?.contract.toLowerCase()).toBe(TEST_CONTRACT)
    expect(JSON.stringify(r.json)).not.toContain('PRIVATE')
  })

  test('both /api/... and bare paths work (Vercel and the dev proxy)', async () => {
    expect((await call('GET', '/health')).status).toBe(200)
    expect((await call('GET', '/api/status')).status).toBe(200)
  })

  test('missing configuration answers 503 with variable names only', async () => {
    const saved = process.env.SCORE_SIGNER_PRIVATE_KEY
    process.env.SCORE_SIGNER_PRIVATE_KEY = 'oops'
    const r = await call('GET', '/api/health')
    process.env.SCORE_SIGNER_PRIVATE_KEY = saved
    expect(r.status).toBe(503)
    expect(r.json?.missing).toEqual(['SCORE_SIGNER_PRIVATE_KEY'])
    expect(JSON.stringify(r.json)).not.toContain('oops')
  })
})

describe('request validation', () => {
  test('rejects bad input without touching state', async () => {
    expect((await call('POST', '/api/session', 'not json')).status).toBe(400)
    expect((await call('POST', '/api/session', [1, 2])).status).toBe(400)
    expect((await call('POST', '/api/session', { address: 'nope', mode: 0 })).status).toBe(400)
    expect((await call('POST', '/api/session', { address: PLAYER, mode: 7 })).status).toBe(400)
    expect((await call('GET', '/api/leaderboard?scope=forever')).status).toBe(400)
    expect((await call('GET', '/api/nowhere')).status).toBe(404)
    expect((await call('POST', '/api/session/0xnope/submit', { moves: [] })).status).toBe(404)
    expect((await call('POST', '/api/session', 'x'.repeat(70_000))).status).toBe(400)
    expect((await getPool().query('SELECT 1 FROM sessions')).rowCount).toBe(0)
  })

  test('uses parameterized SQL: injection text is stored or refused, never executed', async () => {
    const r = await call('GET', `/api/leaderboard?scope=global&search=${encodeURIComponent("'; DROP TABLE sessions; --")}`)
    expect(r.status).toBe(200)
    expect((await getPool().query("SELECT to_regclass('public.sessions') AS t")).rows[0].t).toBe('sessions')
  })
})

describe('CORS', () => {
  test('same-origin by default, allow-listed origins when configured', async () => {
    expect((await call('GET', '/api/health', undefined, { origin: 'https://other.example' })).headers.get('access-control-allow-origin')).toBeNull()
    process.env.CORS_ORIGINS = 'https://puzzle-on-arc.vercel.app,https://*.vercel.app'
    const ok = await call('GET', '/api/health', undefined, { origin: 'https://puzzle-on-arc.vercel.app' })
    const preview = await call('OPTIONS', '/api/session', undefined, { origin: 'https://puzzle-on-arc-git-x.vercel.app' })
    const evil = await call('OPTIONS', '/api/session', undefined, { origin: 'https://evilvercel.app' })
    delete process.env.CORS_ORIGINS
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://puzzle-on-arc.vercel.app')
    expect(preview.status).toBe(204)
    expect(evil.status).toBe(403)
  })
})

describe('cron indexer endpoint', () => {
  test('is closed without the exact CRON_SECRET', async () => {
    const before = rpcCalls
    expect((await call('GET', '/api/cron/index')).status).toBe(401)
    expect((await call('GET', '/api/cron/index', undefined, { authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await call('GET', '/api/cron/index', undefined, { authorization: 'cron-secret-for-tests' })).status).toBe(401)
    const saved = process.env.CRON_SECRET
    delete process.env.CRON_SECRET
    const open = await call('GET', '/api/cron/index', undefined, { authorization: 'Bearer undefined' })
    process.env.CRON_SECRET = saved
    expect(open.status).toBe(401)
    expect(rpcCalls).toBe(before) // unauthorized calls never reach the chain
  })

  test('indexes real-format logs from the RPC and is idempotent', async () => {
    const auth = { authorization: 'Bearer cron-secret-for-tests' }
    await getPool().query('DELETE FROM score_events')
    await getPool().query('DELETE FROM indexer_state')
    const first = await call('GET', '/api/cron/index', undefined, auth)
    expect(first.status).toBe(200)
    expect(first.json?.run).toMatchObject({ caughtUp: true, newEvents: 1, lastBlock: 600, headBlock: 600 })
    const second = await call('GET', '/api/cron/index', undefined, auth)
    expect(second.json?.run.newEvents).toBe(0)
    const rows = (await getPool().query('SELECT player, score, mode, tx_hash FROM score_events')).rows
    expect(rows).toEqual([{ player: PLAYER, score: '4321', mode: 0, tx_hash: TX }])
  })

  test('the leaderboard serves what the contract emitted', async () => {
    const lb = await call('GET', '/api/leaderboard?scope=global&mode=all')
    expect(lb.json?.rows).toHaveLength(1)
    expect(lb.json?.rows[0]).toMatchObject({ rank: 1, player: PLAYER, score: 4321, txHash: TX })
    expect(lb.json?.status).toMatchObject({ ready: true, events: 1 })
    const recent = await call('GET', '/api/recent')
    expect(recent.json?.rows[0].txHash).toBe(TX)
  })
})

describe('on-demand sync during reads', () => {
  test('a read catches up a stale index in bounded steps', async () => {
    await getPool().query("UPDATE indexer_state SET last_block = 399, last_run_at = now() - interval '1 minute'")
    await getPool().query('DELETE FROM score_events')
    const lb = await call('GET', '/api/leaderboard?scope=global&mode=all')
    expect(lb.json?.rows).toHaveLength(1)
    expect(lb.json?.status.ready).toBe(true)
  })
})

describe('game flow through the API', () => {
  test('session, replay validation, signed authorization, profile and achievements', async () => {
    const w = privateKeyToAccount(generatePrivateKey())
    const start = await call('POST', '/api/session', { address: w.address, mode: 0 })
    expect(start.status).toBe(200)
    const { sessionId, seed } = start.json as { sessionId: string; seed: number }
    // Age the session so a 60-move game fits in its clock without waiting.
    await getPool().query('UPDATE sessions SET started_at_ms = started_at_ms - 120000 WHERE id = $1', [sessionId])
    const { moves, score } = playGreedy(seed, 60)
    const done = await call('POST', `/api/session/${sessionId}/submit`, { moves })
    expect(done.status).toBe(200)
    expect(done.json).toMatchObject({ ok: true, score })
    expect(done.json?.authorization).toMatchObject({ player: w.address.toLowerCase(), sessionId, score: String(score), gameMode: 0 })
    const prof = await call('GET', `/api/profile/${w.address}`)
    expect(prof.json?.profile.verifiedGames).toBe(1)
    const unlocked = prof.json?.profile.achievements.filter((a: { unlocked: boolean }) => a.unlocked).map((a: { id: string }) => a.id)
    expect(unlocked).toContain('first-match')
    const stored = (await getPool().query('SELECT achievement_id FROM player_achievements WHERE address = $1', [w.address.toLowerCase()])).rows
    expect(stored.map((r) => r.achievement_id)).toContain('first-match')
  })
})

describe('persistent rate limiting through the API', () => {
  test('429 after the per-minute read budget, per client', async () => {
    const h = { 'x-forwarded-for': '203.0.113.77' }
    let last = 200
    for (let i = 0; i < 125; i++) last = (await call('GET', '/api/status', undefined, h)).status
    expect(last).toBe(429)
    expect((await call('GET', '/api/status', undefined, { 'x-forwarded-for': '203.0.113.78' })).status).toBe(200)
  })
})
