/**
 * Resumable blockchain indexer for ScoreSubmitted events, stored in PostgreSQL.
 *
 * - The cursor (`indexer_state.last_block`) only advances inside the same transaction that stores the
 *   events for that block range, so a crash or RPC failure can never skip blocks.
 * - A run lock with a token stops overlapping runs; the cursor update also checks the token and the
 *   previous cursor, so a run that lost its lock rolls back instead of corrupting state.
 * - Events are inserted with ON CONFLICT DO NOTHING, so re-reading a range is harmless.
 * - It starts at the contract's deployment block, never block 0, and reports progress honestly.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbiItem, type Hex } from 'viem'
import type { IndexedScore, IndexerStatus } from '../src/lib/indexTypes.js'
import { getPool, withTx } from './db.js'
import { CHAIN_ID, getConfig, resolveRpcUrl } from './env.js'

export const EVENT = parseAbiItem(
  'event ScoreSubmitted(address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp)',
)

// Measured against the Arc Testnet public RPC: 10,000-block ranges succeed, 50,000 fail. The span halves on errors.
const MAX_SPAN = 10_000
const MIN_SPAN = 100
const LOCK_SECONDS = 120
const RATE_LIMITED = /exceeds defined limit|rate.?limit|429|too many/i

export interface RawLog {
  player: string
  sessionId: string
  score: bigint
  gameMode: number
  timestamp: bigint
  blockNumber: bigint
  txHash: string
  logIndex: number
}

/** The small slice of chain access the indexer needs. Injectable for tests. */
export interface ChainReader {
  getBlockNumber(): Promise<bigint>
  getLogs(fromBlock: bigint, toBlock: bigint): Promise<RawLog[]>
  getDeployBlock(): Promise<bigint | undefined>
}

export function rpcReader(): ChainReader {
  const { contract } = getConfig()
  const client = createPublicClient({ transport: http(resolveRpcUrl(), { timeout: 15_000, retryCount: 2 }) })
  return {
    getBlockNumber: () => client.getBlockNumber(),
    async getLogs(fromBlock, toBlock) {
      const logs = await client.getLogs({ address: contract, event: EVENT, fromBlock, toBlock })
      const out: RawLog[] = []
      for (const l of logs) {
        if (!l.args.player || !l.args.sessionId || l.args.score === undefined || l.args.gameMode === undefined || l.args.timestamp === undefined) continue
        out.push({
          player: l.args.player,
          sessionId: l.args.sessionId,
          score: l.args.score,
          gameMode: Number(l.args.gameMode),
          timestamp: l.args.timestamp,
          blockNumber: l.blockNumber,
          txHash: l.transactionHash,
          logIndex: l.logIndex,
        })
      }
      return out
    },
    async getDeployBlock() {
      const hash = deployTxHash(contract)
      if (!hash) return undefined
      try {
        return (await client.getTransactionReceipt({ hash })).blockNumber
      } catch {
        return undefined
      }
    },
  }
}

/** Deployment transaction recorded when the contract was deployed (committed in the repo). */
function deployTxHash(contract: string): Hex | undefined {
  try {
    const raw = readFileSync(new URL('../contracts/contract-metadata/ArcMatch36Score.json', import.meta.url), 'utf8')
    const meta = JSON.parse(raw) as { contract_deployments?: { address: string; txHash?: string }[] }
    const d = meta.contract_deployments?.find((x) => x.address.toLowerCase() === contract.toLowerCase())
    return d?.txHash && d.txHash.length === 66 ? (d.txHash as Hex) : undefined
  } catch {
    return undefined
  }
}

interface StateRow {
  contract: string
  chain_id: number
  start_block: string
  last_block: string
  head_block: string
  last_error: string | null
  last_run_at: Date | null
}

async function resolveStartBlock(reader: ChainReader): Promise<bigint> {
  const env = process.env.INDEX_START_BLOCK
  if (env && /^\d+$/.test(env)) return BigInt(env)
  const deployed = await reader.getDeployBlock()
  if (deployed !== undefined) return deployed
  // Never guess: a wrong start would silently skip history.
  throw new Error('Cannot determine the contract deployment block. Set INDEX_START_BLOCK.')
}

async function ensureState(reader: ChainReader): Promise<void> {
  const { contract } = getConfig()
  const pool = getPool()
  const { rows } = await pool.query<StateRow>('SELECT contract, chain_id FROM indexer_state WHERE id = 1')
  const row = rows[0]
  if (row && row.contract === contract.toLowerCase() && row.chain_id === CHAIN_ID) return
  const start = await resolveStartBlock(reader)
  await withTx(async (c) => {
    if (row) {
      // The configured contract changed: the cached events belong to another deployment.
      await c.query('DELETE FROM score_events')
      await c.query('DELETE FROM indexer_state WHERE id = 1')
    }
    await c.query(
      `INSERT INTO indexer_state (id, contract, chain_id, start_block, last_block) VALUES (1, $1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [contract.toLowerCase(), CHAIN_ID, start.toString(), (start - 1n).toString()],
    )
  })
}

function sanitize(e: unknown): string {
  const msg = e instanceof Error ? e.message : 'RPC error'
  return msg.replace(/https?:\/\/\S+/g, '[rpc]').replace(/\s+/g, ' ').slice(0, 200)
}

class LostLockError extends Error {}

export interface RunOptions {
  /** Stop starting new ranges after this many milliseconds. */
  maxMs?: number
  maxRanges?: number
  reader?: ChainReader
  /** Initial block range per eth_getLogs call (default and maximum 10,000). */
  span?: number
}

export interface RunResult {
  ran: boolean
  /** Another run holds the lock. */
  locked: boolean
  ranges: number
  newEvents: number
  lastBlock: number
  headBlock: number
  caughtUp: boolean
  error: string | null
}

export async function runIndexer(opts: RunOptions = {}): Promise<RunResult> {
  const reader = opts.reader ?? rpcReader()
  const pool = getPool()
  const deadline = Date.now() + (opts.maxMs ?? 50_000)
  const maxRanges = opts.maxRanges ?? 1000
  const empty: RunResult = { ran: false, locked: false, ranges: 0, newEvents: 0, lastBlock: 0, headBlock: 0, caughtUp: false, error: null }

  try {
    await ensureState(reader)
  } catch (e) {
    const error = sanitize(e)
    return { ...empty, error }
  }

  const token = randomBytes(16).toString('hex')
  const lock = await pool.query<StateRow>(
    `UPDATE indexer_state SET lock_token = $1, lock_until = now() + make_interval(secs => $2), last_run_at = now()
     WHERE id = 1 AND (lock_until IS NULL OR lock_until < now()) RETURNING last_block, head_block`,
    [token, LOCK_SECONDS],
  )
  if (lock.rowCount !== 1) return { ...empty, locked: true }

  let last = BigInt(lock.rows[0].last_block)
  let head = BigInt(lock.rows[0].head_block)
  let span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, opts.span ?? MAX_SPAN))
  let ranges = 0
  let newEvents = 0
  let error: string | null = null

  try {
    head = await reader.getBlockNumber()
    await pool.query('UPDATE indexer_state SET head_block = $2 WHERE id = 1 AND lock_token = $1', [token, head.toString()])
    let failures = 0
    while (last < head && ranges < maxRanges && Date.now() < deadline) {
      const from = last + 1n
      const to = from + BigInt(span) - 1n > head ? head : from + BigInt(span) - 1n
      let logs: RawLog[]
      try {
        logs = await reader.getLogs(from, to)
      } catch (e) {
        // Range too large or a transient RPC error: shrink and retry; give up this run at the floor.
        failures++
        if (RATE_LIMITED.test(e instanceof Error ? e.message : '')) {
          // Throttled, not too large: wait and retry the same range, then stop this run and resume later.
          const wait = Math.min(4000, 500 * 2 ** failures)
          if (failures >= 4 || Date.now() + wait >= deadline) throw e
          await new Promise((r) => setTimeout(r, wait))
          continue
        }
        if (span > MIN_SPAN) span = Math.max(MIN_SPAN, Math.floor(span / 2))
        else if (failures >= 3) throw e
        continue
      }
      failures = 0
      await withTx(async (c) => {
        for (const l of logs) {
          const res = await c.query(
            `INSERT INTO score_events (tx_hash, log_index, block_number, player, session_id, score, mode, block_timestamp)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
            [l.txHash, l.logIndex, l.blockNumber.toString(), l.player.toLowerCase(), l.sessionId, l.score.toString(), l.gameMode, l.timestamp.toString()],
          )
          newEvents += res.rowCount ?? 0
        }
        // The cursor moves only if this run still owns the lock and nobody advanced it meanwhile.
        const moved = await c.query(
          `UPDATE indexer_state SET last_block = $3, last_success_at = now(), last_error = NULL,
             lock_until = now() + make_interval(secs => $4)
           WHERE id = 1 AND lock_token = $1 AND last_block = $2`,
          [token, last.toString(), to.toString(), LOCK_SECONDS],
        )
        if (moved.rowCount !== 1) throw new LostLockError('Indexer lock lost')
      })
      last = to
      ranges++
      if (span < MAX_SPAN) span = Math.min(MAX_SPAN, span * 2)
    }
  } catch (e) {
    error = e instanceof LostLockError ? 'Another indexer run took over.' : sanitize(e)
    if (!(e instanceof LostLockError)) {
      await pool.query('UPDATE indexer_state SET last_error = $2 WHERE id = 1 AND lock_token = $1', [token, error]).catch(() => undefined)
    }
  } finally {
    await pool
      .query('UPDATE indexer_state SET lock_token = NULL, lock_until = NULL WHERE id = 1 AND lock_token = $1', [token])
      .catch(() => undefined)
  }
  return { ran: true, locked: false, ranges, newEvents, lastBlock: Number(last), headBlock: Number(head), caughtUp: last >= head && error === null, error }
}

/**
 * Incremental sync for read requests. Runs a small bounded pass when the last run is older than
 * `staleMs`. Never throws and never blocks on another run: the lock decides.
 */
export async function syncOnRead(staleMs = 10_000, reader?: ChainReader): Promise<void> {
  try {
    const { rows } = await getPool().query<{ stale: boolean }>(
      'SELECT (last_run_at IS NULL OR last_run_at < now() - make_interval(secs => $1)) AS stale FROM indexer_state WHERE id = 1',
      [staleMs / 1000],
    )
    if (rows[0] && !rows[0].stale) return
    await runIndexer({ maxMs: 6_000, maxRanges: 3, reader })
  } catch (e) {
    console.warn('On-demand index sync skipped:', sanitize(e))
  }
}

export async function getIndexerStatus(): Promise<IndexerStatus> {
  const pool = getPool()
  const { rows } = await pool.query<{ start_block: string; last_block: string; head_block: string; last_error: string | null }>(
    'SELECT start_block, last_block, head_block, last_error FROM indexer_state WHERE id = 1',
  )
  const count = await pool.query<{ n: string }>('SELECT count(*) AS n FROM score_events')
  const r = rows[0]
  if (!r) return { ready: false, startBlock: -1, indexedBlock: 0, headBlock: 0, blocksRemaining: 0, events: 0, lastError: null }
  const last = Number(r.last_block)
  const head = Number(r.head_block)
  return {
    ready: head > 0 && last >= head,
    startBlock: Number(r.start_block),
    indexedBlock: Math.max(0, last),
    headBlock: head,
    blocksRemaining: Math.max(0, head - last),
    events: Number(count.rows[0].n),
    lastError: r.last_error,
  }
}

export async function loadEvents(): Promise<IndexedScore[]> {
  const { rows } = await getPool().query<{
    tx_hash: string
    log_index: number
    block_number: string
    player: string
    session_id: string
    score: string
    mode: number
    block_timestamp: string
  }>('SELECT tx_hash, log_index, block_number, player, session_id, score, mode, block_timestamp FROM score_events ORDER BY block_number, log_index')
  return rows.map((r) => ({
    player: r.player,
    sessionId: r.session_id,
    score: Number(r.score),
    mode: r.mode,
    timestamp: Number(r.block_timestamp),
    blockNumber: Number(r.block_number),
    txHash: r.tx_hash,
    logIndex: r.log_index,
  }))
}
