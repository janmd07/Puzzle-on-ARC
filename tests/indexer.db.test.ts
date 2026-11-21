/** Indexer tests against a real PostgreSQL with a scripted chain reader. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { getPool } from '../server/db'
import { getIndexerStatus, loadEvents, runIndexer, type ChainReader, type RawLog } from '../server/indexer'
import { createTestDb } from './helpers/db'

let db: Awaited<ReturnType<typeof createTestDb>>
beforeAll(async () => {
  db = await createTestDb()
})
afterAll(async () => {
  await db.drop()
})
beforeEach(async () => {
  await getPool().query('DELETE FROM score_events')
  await getPool().query('DELETE FROM indexer_state')
  process.env.INDEX_START_BLOCK = '100'
})

const sid = (n: number) => `0x${n.toString(16).padStart(64, '0')}`
const log = (block: number, n: number): RawLog => ({
  player: '0x00000000000000000000000000000000000000a1',
  sessionId: sid(n),
  score: BigInt(1000 + n),
  gameMode: 0,
  timestamp: 1_700_000_000n + BigInt(n),
  blockNumber: BigInt(block),
  txHash: sid(10_000 + n),
  logIndex: 0,
})

/** A chain with events at fixed blocks. Can be told to fail or to wait. */
function chain(head: number, at: Record<number, RawLog>, hooks: { fail?: (from: bigint, to: bigint) => boolean; gate?: Promise<void>; calls?: [bigint, bigint][] } = {}): ChainReader {
  return {
    getBlockNumber: async () => BigInt(head),
    getDeployBlock: async () => undefined,
    async getLogs(from, to) {
      hooks.calls?.push([from, to])
      if (hooks.gate) await hooks.gate
      if (hooks.fail?.(from, to)) throw new Error('rpc exploded at https://example.invalid/key123')
      return Object.entries(at)
        .filter(([b]) => BigInt(b) >= from && BigInt(b) <= to)
        .map(([, l]) => l)
    },
  }
}

describe('cursor and idempotency', () => {
  test('starts at the configured block, never block 0, and indexes everything', async () => {
    const calls: [bigint, bigint][] = []
    const r = await runIndexer({ reader: chain(1000, { 150: log(150, 1), 999: log(999, 2) }, { calls }), span: 300 })
    expect(r.caughtUp).toBe(true)
    expect(calls[0][0]).toBe(100n)
    expect((await loadEvents()).map((e) => e.blockNumber)).toEqual([150, 999])
    const st = await getIndexerStatus()
    expect(st).toMatchObject({ ready: true, startBlock: 100, indexedBlock: 1000, headBlock: 1000, blocksRemaining: 0, events: 2 })
  })

  test('re-running never duplicates events or skips blocks', async () => {
    const reader = chain(500, { 200: log(200, 1), 400: log(400, 2) })
    await runIndexer({ reader })
    await runIndexer({ reader })
    await getPool().query('UPDATE indexer_state SET last_block = 150') // force a re-read of old ranges
    await runIndexer({ reader })
    expect((await loadEvents()).length).toBe(2)
    expect((await getIndexerStatus()).indexedBlock).toBe(500)
  })

  test('new blocks are picked up incrementally from the saved cursor', async () => {
    await runIndexer({ reader: chain(300, { 120: log(120, 1) }) })
    const calls: [bigint, bigint][] = []
    await runIndexer({ reader: chain(350, { 120: log(120, 1), 340: log(340, 2) }, { calls }) })
    expect(calls[0][0]).toBe(301n)
    expect((await loadEvents()).length).toBe(2)
  })
})

describe('failure and recovery', () => {
  test('a failing range leaves the cursor before it, records a sanitized error, and recovery resumes with no gap', async () => {
    const at = { 120: log(120, 1), 650: log(650, 2), 900: log(900, 3) }
    const broken = chain(1000, at, { fail: (_from, to) => to >= 500n })
    const r1 = await runIndexer({ reader: broken, span: 200 })
    expect(r1.error).toBeTruthy()
    const mid = await getIndexerStatus()
    expect(mid.indexedBlock).toBeLessThan(500)
    expect(mid.lastError).not.toContain('example.invalid') // RPC addresses are never stored
    expect((await loadEvents()).map((e) => e.blockNumber)).toEqual([120])
    // The RPC recovers: a later run continues from the cursor and finds the rest.
    const r2 = await runIndexer({ reader: chain(1000, at) })
    expect(r2.caughtUp).toBe(true)
    expect((await loadEvents()).map((e) => e.blockNumber)).toEqual([120, 650, 900])
    expect((await getIndexerStatus()).lastError).toBeNull()
  })

  test('the lock is released after a failure so the next run can start', async () => {
    await runIndexer({ reader: chain(400, {}, { fail: () => true }) })
    const row = (await getPool().query('SELECT lock_token FROM indexer_state')).rows[0]
    expect(row.lock_token).toBeNull()
  })

  test('refuses to guess a start block', async () => {
    delete process.env.INDEX_START_BLOCK
    const r = await runIndexer({ reader: chain(1000, {}) })
    expect(r.ran).toBe(false)
    expect(r.error).toContain('INDEX_START_BLOCK')
    expect((await getPool().query('SELECT 1 FROM indexer_state')).rowCount).toBe(0)
  })

  test('honors the time and range budget and reports it is not caught up', async () => {
    const r = await runIndexer({ reader: chain(100_000, {}), span: 100, maxRanges: 3 })
    expect(r.ranges).toBe(3)
    expect(r.caughtUp).toBe(false)
    const st = await getIndexerStatus()
    expect(st.ready).toBe(false)
    expect(st.blocksRemaining).toBeGreaterThan(90_000)
  })
})

describe('concurrent runs', () => {
  test('overlapping runs are serialized by the lock', async () => {
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    const at = { 150: log(150, 1) }
    const slow = runIndexer({ reader: chain(300, at, { gate }) })
    await new Promise((r) => setTimeout(r, 150))
    const second = await runIndexer({ reader: chain(300, at) })
    expect(second.locked).toBe(true)
    release()
    const first = await slow
    expect(first.caughtUp).toBe(true)
    expect((await loadEvents()).length).toBe(1)
  })

  test('a run that lost its lock rolls back instead of corrupting the cursor', async () => {
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    const at = { 150: log(150, 1) }
    const stale = runIndexer({ reader: chain(300, at, { gate }) })
    await new Promise((r) => setTimeout(r, 150))
    // The first run stalls past its lock lifetime; a second run legitimately takes over and finishes.
    await getPool().query("UPDATE indexer_state SET lock_until = now() - interval '1 second'")
    const takeover = await runIndexer({ reader: chain(300, at) })
    expect(takeover.caughtUp).toBe(true)
    release()
    const lost = await stale
    expect(lost.error).toContain('took over')
    expect((await getIndexerStatus()).indexedBlock).toBe(300)
    expect((await loadEvents()).length).toBe(1)
  })
})
